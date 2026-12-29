"""Bake selected static Principled surfaces into glTF-compatible PBR textures."""
import os

import bpy


CHANNELS = ("Base Color", "Roughness", "Metallic", "Normal")


def check_static_inputs(bsdf, name):
    pending = [link.from_socket for c in CHANNELS for link in bsdf.inputs[c].links]
    seen = set()
    while pending:
        source = pending.pop()
        if source.as_pointer() in seen:
            continue
        seen.add(source.as_pointer())
        node = source.node
        view_dependent = (node.type in {"CAMERA", "LIGHT_PATH", "FRESNEL", "LAYER_WEIGHT", "SCRIPT"}
                          or (node.type == "TEX_COORD" and source.name in {"Camera", "Window", "Reflection"})
                          or (node.type == "NEW_GEOMETRY" and source.name in {"Incoming", "Backfacing"}))
        if view_dependent or (node.type == "TEX_IMAGE" and node.image
                              and node.image.source in {"SEQUENCE", "MOVIE"}):
            raise ValueError(f"{name!r}: {node.name!r} needs view- or time-dependent shading")
        if node.type == "GROUP" and node.node_tree:
            for output in node.node_tree.nodes:
                if output.type == "GROUP_OUTPUT" and output.is_active_output:
                    sockets = [s for s in output.inputs if s.identifier == source.identifier]
                    pending.extend(link.from_socket for s in sockets for link in s.links)
        pending.extend(link.from_socket for s in node.inputs for link in s.links)


def surface_for(scene, name):
    obj = scene.objects.get(name)
    if not obj or obj.type != "MESH" or obj.hide_render or name not in bpy.context.view_layer.objects:
        raise ValueError(f"Choose a renderable mesh for web baking: {name!r}")
    if (obj.data.users > 1 or obj.library or obj.data.library or obj.animation_data
            or obj.data.shape_keys or obj.find_armature() or obj.is_instancer or obj.constraints
            or any(mod.type in {"CLOTH", "SOFT_BODY", "FLUID", "DYNAMIC_PAINT", "NODES"} for mod in obj.modifiers)):
        raise ValueError(f"{name!r}: select a local, single-user static mesh to bake")
    if any(instance.is_instance and instance.object.original == obj
           for instance in bpy.context.evaluated_depsgraph_get().object_instances):
        raise ValueError(f"{name!r}: a collection instance shares this mesh across placements")
    if len(obj.material_slots) != 1 or not (mat := obj.material_slots[0].material) or not mat.use_nodes:
        raise ValueError(f"{name!r}: web baking requires one node-based material on the mesh")
    output = mat.node_tree.get_output_node("CYCLES")
    link = output and output.inputs["Surface"].links
    bsdf = link[0].from_node if link else None
    if not bsdf or bsdf.type != "BSDF_PRINCIPLED":
        raise ValueError(f"{name!r}: connect one Principled BSDF directly to Material Output")
    unsupported = [s.name for s in bsdf.inputs if s.is_linked and s.name not in CHANNELS]
    unsupported.extend(s for s in ("Volume", "Displacement") if output.inputs[s].is_linked)
    if unsupported or bsdf.inputs["Alpha"].default_value < 1 or bsdf.inputs["Transmission Weight"].default_value:
        raise ValueError(f"{name!r}: bake an opaque surface with links only to {', '.join(CHANNELS)}; "
                         f"unsupported connections: {', '.join(unsupported) or 'alpha or transmission'}")
    if not any(bsdf.inputs[c].is_linked for c in CHANNELS):
        raise ValueError(f"{name!r}: its PBR channels are constant and already export directly")
    if mat.node_tree.animation_data:
        raise ValueError(f"{name!r}: bake an unanimated material")
    check_static_inputs(bsdf, name)
    return obj, mat


def make_atlas(obj, size):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    graph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(graph), preserve_all_data_layers=True,
                                            depsgraph=graph)
    obj.modifiers.clear()
    obj.data = mesh
    original_uv = next((layer.name for layer in mesh.uv_layers if layer.active_render), None)
    atlas = mesh.uv_layers.new(name="Web bake atlas", do_init=False)
    atlas_name = atlas.name  # Mode changes invalidate Blender RNA references to UV layers.
    mesh.uv_layers.active = atlas
    bpy.ops.object.mode_set(mode="EDIT")
    try:
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(island_margin=4 / size, correct_aspect=False)
    finally:
        bpy.ops.object.mode_set(mode="OBJECT")
    if original_uv:
        mesh.uv_layers[original_uv].active_render = True
    return atlas_name


def bake_object(obj, original, size):
    uv_name = make_atlas(obj, size)
    material = original.copy()
    material.name = f"{obj.name} • web surface"
    obj.material_slots[0].material = material
    tree = material.node_tree
    output = tree.get_output_node("CYCLES")
    # glTF must see the same output that Cycles baked, including dual-engine source materials.
    for other in list(tree.nodes):
        if other.type == "OUTPUT_MATERIAL" and other != output:
            tree.nodes.remove(other)
    output.target = "ALL"
    surface = output.inputs["Surface"]
    shader = surface.links[0].from_socket
    bsdf = shader.node
    uv = tree.nodes.new("ShaderNodeUVMap")
    uv.uv_map = uv_name
    emission = tree.nodes.new("ShaderNodeEmission")
    baked = {}
    for channel in CHANNELS:
        socket = bsdf.inputs[channel]
        if not socket.is_linked:
            continue
        img = bpy.data.images.new(f"{obj.name} • {channel}", width=size, height=size, alpha=False)
        img.colorspace_settings.name = "sRGB" if channel == "Base Color" else "Non-Color"
        texture = tree.nodes.new("ShaderNodeTexImage")
        texture.image = img
        tree.nodes.active = texture
        normal = channel == "Normal"
        if not normal:
            tree.links.new(socket.links[0].from_socket, emission.inputs["Color"])
            tree.links.new(emission.outputs[0], surface)
        result = bpy.ops.object.bake(type="NORMAL" if normal else "EMIT", normal_space="TANGENT",
                                     target="IMAGE_TEXTURES", save_mode="INTERNAL",
                                     uv_layer=uv_name, use_selected_to_active=False, use_clear=True, margin=2)
        tree.links.new(shader, surface)
        if result != {"FINISHED"}:
            raise RuntimeError(f"Could not bake {obj.name!r} / {channel}: {result}")
        img.pack()
        tree.links.new(uv.outputs["UV"], texture.inputs["Vector"])
        baked[channel] = texture
    tree.nodes.remove(emission)
    for channel, texture in baked.items():
        source = texture.outputs["Color"]
        if channel == "Normal":
            normal_map = tree.nodes.new("ShaderNodeNormalMap")
            normal_map.uv_map = uv_name
            tree.links.new(source, normal_map.inputs["Color"])
            source = normal_map.outputs["Normal"]
        tree.links.new(source, bsdf.inputs[channel])


def bake_web_objects(scene, names, size):
    targets = [surface_for(scene, name) for name in dict.fromkeys(names)]
    # These are material values and tangent normals. No lighting samples are needed.
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 1
    scene.cycles.use_adaptive_sampling = False
    scene.render.threads_mode = "FIXED"
    scene.render.threads = min(4, os.cpu_count() or 1)
    for obj, material in targets:
        bake_object(obj, material, size)
