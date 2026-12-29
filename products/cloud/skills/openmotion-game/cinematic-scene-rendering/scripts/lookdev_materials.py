"""Wire explicitly named PBR maps onto existing, single-Principled material slots."""
import json
from pathlib import Path

import bpy


def apply_manifest(manifest):
    slots = json.loads(manifest.read_text(encoding="utf-8"))
    if not isinstance(slots, dict) or not slots:
        raise ValueError("Expected a JSON object keyed by material names")
    for name, maps in slots.items():
        mat = bpy.data.materials.get(name)
        if mat is None or not mat.use_nodes:
            raise ValueError(f"Cannot find node material: {name}")
        if not maps or not isinstance(maps, dict):
            raise ValueError(f"Expected map paths for {name}")
        if set(maps) - {"color", "roughness", "metallic", "normal_gl", "orm"}:
            raise ValueError(f"Unknown PBR map for {name}: {list(maps)}")
        if "orm" in maps and ("roughness" in maps or "metallic" in maps):
            raise ValueError("Choose ORM or separate roughness and metallic files")
        tree = mat.node_tree
        output = next((n for n in tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)
        surface = output.inputs["Surface"].links if output else []
        if not surface or surface[0].from_node.type != "BSDF_PRINCIPLED":
            raise ValueError(f"{name} has a layered surface. Edit that shader explicitly.")
        shader = surface[0].from_node
        for row, (kind, filename) in enumerate(maps.items()):
            path = (manifest.parent / filename).resolve(strict=True)
            tex = tree.nodes.new("ShaderNodeTexImage")
            # Image color space belongs to the datablock. A reused path may serve two roles.
            tex.image = bpy.data.images.load(str(path), check_existing=False)
            tex.image.colorspace_settings.name = "sRGB" if kind == "color" else "Non-Color"
            tex.label, tex.location = kind, (shader.location.x - 540, shader.location.y - row * 245)
            signal = tex.outputs["Color"]
            if kind == "normal_gl":
                normal = tree.nodes.new("ShaderNodeNormalMap")
                normal.location = (tex.location.x + 275, tex.location.y)
                tree.links.new(signal, normal.inputs["Color"])
                tree.links.new(normal.outputs["Normal"], shader.inputs["Normal"])
            elif kind == "orm":
                split = tree.nodes.new("ShaderNodeSeparateColor")
                split.location = (tex.location.x + 275, tex.location.y)
                tree.links.new(signal, split.inputs["Color"])
                tree.links.new(split.outputs["Green"], shader.inputs["Roughness"])
                tree.links.new(split.outputs["Blue"], shader.inputs["Metallic"])
            else:
                socket = {"color": "Base Color", "roughness": "Roughness", "metallic": "Metallic"}[kind]
                tree.links.new(signal, shader.inputs[socket])
