"""Verify textured part replacement and original skin animation through Blender GLB round trips."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

WORKER = Path(__file__).resolve().parents[1] / "skills/openmotion-game/scripts/forge_workers/stitch_part.py"


def blender_path():
    config = Path.home()/".config/local-3d-asset-forge/blender-bin"
    return os.environ.get("BLENDER_BIN") or shutil.which("blender") or (config.read_text().strip() if config.is_file() else None)


def blender_fixture(directory):
    import bmesh
    import bpy
    import math
    import numpy as np
    from mathutils import Euler, Matrix, Vector
    sys.path.insert(0,str(WORKER.parent))
    import stitch_part as worker

    def save(path):
        bpy.ops.export_scene.gltf(filepath=str(path),export_format="GLB")

    def tube(name, centers, n, inverse=None, with_texture=False):
        points = [Vector(p) for p in centers]
        vertices, faces = [], []
        for k,p in enumerate(points):
            tangent = (points[min(k+1,len(points)-1)] - points[max(0,k-1)]).normalized()
            left = Vector((0,1,0))
            side = tangent.cross(left).normalized()
            for j in range(n):
                a = 2*math.pi*j/n
                q = p + .30*math.cos(a)*left + .23*math.sin(a)*side
                vertices.append(inverse @ q if inverse else q)
        for k in range(len(points)-1):
            for j in range(n):
                a=k*n+j; b=k*n+(j+1)%n
                faces.extend([(a,b,b+n),(a,b+n,a+n)])
        faces += [tuple(reversed(range(n))), tuple(range(len(vertices)-n,len(vertices)))]
        me = bpy.data.meshes.new(name)
        me.from_pydata(vertices,[],faces)
        mat = bpy.data.materials.new(name+" finish")
        mat.use_nodes=True
        if with_texture:
            image=bpy.data.images.new("Body weave",4,4)
            image.pixels[:]=[.32,.17,.07,1.]*16
            image.pack()
            tex=mat.node_tree.nodes.new("ShaderNodeTexImage");tex.image=image
            shader=mat.node_tree.nodes.get("Principled BSDF")
            mat.node_tree.links.new(tex.outputs["Color"],shader.inputs["Base Color"])
        me.materials.append(mat)
        uv=me.uv_layers.new(name="UVMap")
        for poly in me.polygons:
            for li in poly.loop_indices:
                v=me.vertices[me.loops[li].vertex_index].co
                uv.data[li].uv=(v.x*.097+v.y*.071+.42,v.z*.067+.3)
        ob=bpy.data.objects.new(name,me);bpy.context.collection.objects.link(ob)
        return ob

    base, donor, out = (directory/(n+".glb") for n in ("body","donor","result"))
    placement=directory/"placement.json"
    bpy.ops.wm.read_factory_settings(use_empty=True)
    object_transform=Matrix.Translation((.2,.7,-.3)) @ Euler((.18,-.26,.21)).to_matrix().to_4x4()
    source=tube("Body",[(0,0,2),(0,0,1),(0,0,-1),(1,0,-2),(2,0,-1),(2,0,1),(2,0,2)],12,object_transform.inverted(),True)
    source.matrix_world=object_transform
    save(base)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    fit=Matrix.Translation((.6,-1.1,.42)) @ Euler((.52,-.3,.14)).to_matrix().to_4x4() @ Matrix.Scale(1.37,4)
    tube("Body",[(0,0,-.6),(0,0,.15),(0,0,1.25),(.18,0,1.9),(.31,0,2.85)],19,fit.inverted())
    save(donor)
    marks=[[0.,0.,0.],[.25,.1,.12],[0.,-.13,.75],[.01,.27,.5]]
    cfg={"landmarks":{"base":marks,"patch":[list(fit.inverted()@Vector(p)) for p in marks]},
         "base_object":"Body","patch_object":"Body",
         "collar":{"center":[0,0,.43],"normal":[0,0,1],"radius":.51,"band":.075}}
    def check_preview(source_path, settings, name):
        selection = directory / (name + ".json")
        selection.write_text(json.dumps({k: v for k, v in settings.items() if k != "landmarks"}))
        path = directory / (name + ".glb")
        summary = worker.preview_region(source_path, selection, path)
        assert 0 < summary["selected_faces_after_cut"] < summary["total_faces_after_cut"]
        worker.check_source(path)
        bpy.ops.wm.read_factory_settings(use_empty=True)
        shown, _ = worker.load_mesh(path, None)
        assert shown.find_armature() is None
        groups = {}
        for face in shown.data.polygons:
            center = shown.matrix_world @ face.center
            material = shown.data.materials[face.material_index].name
            groups[tuple(round(v, 4) for v in center)] = material
        return groups, summary["selected_faces_after_cut"]

    forward, selected = check_preview(base, cfg, "forward")
    assert all(material == "Retain" for center, material in forward.items() if center[0] > 1.6)
    tip = [material for center, material in forward.items() if center[0] < .35 and center[2] > 1.4]
    assert tip and set(tip) == {"Replace"}
    backward, _ = check_preview(base, {**cfg, "collar": {**cfg["collar"], "normal": [0,0,-1]}}, "backward")
    assert forward.keys() == backward.keys() and all(backward[p] != mat for p, mat in forward.items())
    placement.write_text(json.dumps(cfg))
    def expect_failure(text):
        try: worker.run(base,donor,placement,out)
        except ValueError as exc:
            assert text in str(exc),(text,str(exc))
        else: raise AssertionError("Expected failure: "+text)
        assert not out.exists()
    # Both arms cross this infinite plane. A radius spanning both is ambiguous.
    cfg["collar"]["radius"]=3.2;placement.write_text(json.dumps(cfg))
    expect_failure("multiple contours")
    cfg["collar"]["radius"]=.51
    cfg["landmarks"]["base"][-1]=[3,2,-1];placement.write_text(json.dumps(cfg))
    expect_failure("residual")
    cfg["landmarks"]["base"][-1]=[.01,.27,.5];placement.write_text(json.dumps(cfg))
    overlap=directory/"intersecting.glb"
    bpy.ops.wm.read_factory_settings(use_empty=True)
    tube("Body",[(0,0,-.6),(0,0,.15),(0,0,.95),(.6,0,1.3),(2.45,0,1.3)],19,fit.inverted())
    save(overlap)
    try: worker.run(base,overlap,placement,out)
    except ValueError as exc: assert "intersects" in str(exc),str(exc)
    else: raise AssertionError("Donor intersected the other arm")
    assert not out.exists()
    result=worker.run(base,donor,placement,out)
    assert result["removed_base_faces_after_cut"] == selected
    assert result["bridge_triangles"] >= 31 and result["max_landmark_residual"] < 1e-5
    data=out.read_bytes()
    try: worker.run(base,donor,placement,out)
    except ValueError as exc: assert "already exists" in str(exc)
    else: raise AssertionError("Existing output was overwritten")
    assert out.read_bytes()==data

    def read(path):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        obj,_=worker.load_mesh(path,None)
        return obj
    def untouched(obj):
        result=[]
        mesh=obj.data;uv=mesh.uv_layers.active.data
        for f in mesh.polygons:
            vertices=[obj.matrix_world@mesh.vertices[mesh.loops[i].vertex_index].co for i in f.loop_indices]
            if min(p.x for p in vertices)>1.6:
                result.append(tuple(sorted(tuple(round(float(v),5) for v in [*p,*uv[i].uv]) for p,i in zip(vertices,f.loop_indices))))
        return sorted(result)
    original=untouched(read(base))
    obj=read(out)
    assert original and untouched(obj)==original, "Adjacent branch geometry or its local UV changed"
    assert any(im.packed_file for im in bpy.data.images), "Embedded diffuse image was lost"
    coords=[obj.matrix_world@v.co for v in obj.data.vertices]
    assert not any(abs(v.z-2)<1e-4 and abs(v.x)<.32 for v in coords), "The original distal end survived"
    assert max(v.z for v in coords)>2.8 and len(obj.data.materials)==2
    bm=bmesh.new();bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=2e-6)
    assert all(e.is_contiguous and e.is_manifold for e in bm.edges), "Export has an open or mis-wound seam"
    visited=set();todo=[next(iter(bm.verts))]
    while todo:
        v=todo.pop()
        if v not in visited:
            visited.add(v);todo.extend(e.other_vert(v) for e in v.link_edges)
    assert len(visited)==len(bm.verts),"Donor remained a disconnected overlay"
    bm.free()
    # Animate both branches. The installed donor should follow only Wrist, while
    # the distant branch keeps its bone influences and exact animation channels.
    original_obj=read(base)
    armdata=bpy.data.armatures.new("Armature")
    rig=bpy.data.objects.new("Rig",armdata)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active=rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    root=armdata.edit_bones.new("Root");root.head=(0,0,-1.9);root.tail=(0,0,-.8)
    for name,x in (("Wrist",0.),("Other",2.)):
        bone=armdata.edit_bones.new(name);bone.head=(x,0,.4);bone.tail=(x,0,1.1);bone.parent=root
    bpy.ops.object.mode_set(mode="OBJECT")
    original_obj.parent=rig
    mod=original_obj.modifiers.new("Armature","ARMATURE");mod.object=rig
    groups={name:original_obj.vertex_groups.new(name=name) for name in ("Root","Wrist","Other")}
    for v in original_obj.data.vertices:
        xyz=original_obj.matrix_world @ v.co
        factor=max(0.,min(.86,(xyz.z+.5)/1.8))
        groups["Root"].add([v.index],1-factor,"REPLACE")
        if factor:
            groups["Wrist" if xyz.x<1 else "Other"].add([v.index],factor,"REPLACE")
    for name,angle in (("Wrist",.65),("Other",-.27)):
        pose=rig.pose.bones[name];pose.rotation_mode="XYZ"
        for frame,rot in ((1,0.),(18,angle)):
            pose.rotation_euler=(rot,0,0);pose.keyframe_insert("rotation_euler",frame=frame)
    bpy.context.scene.frame_set(1)
    skinned=directory/"skinned.glb";rigged_out=directory/"skinned-result.glb"
    save(skinned)
    cfg["base_object"]="Body";cfg["base_bone"]="Wrist";placement.write_text(json.dumps(cfg))
    rig_preview, _ = check_preview(skinned, cfg, "rig-region")
    rig_tip = [mat for p, mat in rig_preview.items() if p[0] < .35 and p[2] > 1.4]
    other_branch = [mat for p, mat in rig_preview.items() if p[0] > 1.6]
    assert set(rig_tip) == {"Replace"} and set(other_branch) == {"Retain"}
    assert worker.preflight(skinned,placement)["preflight"]=="ok"
    worker.run(skinned,donor,placement,rigged_out)
    import part_skin
    d0,buf0=part_skin.unpack(skinned);d1,buf1=part_skin.unpack(rigged_out)
    for tag in ("nodes","skins","animations","scenes"):
        assert d0[tag]==d1[tag], "Rest hierarchy, weights binding, or original animation changed"
    assert buf0[:d0["buffers"][0]["byteLength"]]==buf1[:d0["buffers"][0]["byteLength"]]

    def pose_samples(path):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(path),merge_vertices=True)
        scene=bpy.context.scene;scene.frame_set(1);bpy.context.view_layer.update()
        o=next(x for x in scene.objects if x.type=="MESH")
        ar=o.find_armature()
        def influences(v):
            return tuple(sorted((o.vertex_groups[g.group].name,round(g.weight,4)) for g in v.groups if g.weight>1e-5))
        coords=[o.matrix_world @ v.co for v in o.data.vertices]
        distant=[i for i,p in enumerate(coords) if p.x>1.65]
        tip=max(range(len(coords)),key=lambda i:coords[i].z)
        samples={}
        for frame in (1,9,18):
            scene.frame_set(frame);bpy.context.view_layer.update()
            ev=o.evaluated_get(bpy.context.evaluated_depsgraph_get())
            def position(i):return ev.matrix_world @ ev.data.vertices[i].co
            samples[frame]=sorted(set(tuple(round(x,4) for x in position(i))+influences(o.data.vertices[i]) for i in distant))
            if path==rigged_out:
                assert influences(o.data.vertices[tip])==(("Wrist",1.),)
                wrist=ar.pose.bones["Wrist"]
                expected=ar.matrix_world @ wrist.matrix @ wrist.bone.matrix_local.inverted() @ ar.matrix_world.inverted() @ coords[tip]
                assert (position(tip)-expected).length < 8e-5, "Donor does not follow the animated wrist"
        if path==rigged_out:
            seam=[influences(o.data.vertices[i]) for i,p in enumerate(coords) if abs(p.z-.43)<2e-4 and abs(p.x)<.35]
            assert seam and all(len(weights)==2 for weights in seam), "Base seam lost interpolated joint weights"
        return samples
    old_samples,new_samples=pose_samples(skinned),pose_samples(rigged_out)
    assert old_samples==new_samples and old_samples[1]!=old_samples[18],"Adjacent branch animation or weights changed"
    try:worker.run(base,skinned,placement,directory/"bad.glb")
    except ValueError as exc:assert "static" in str(exc)
    else:raise AssertionError("Skinned donor should not be accepted")
    print("STITCH_INTEGRATION_OK",json.dumps(result))


class StitchParts(unittest.TestCase):
    def test_static_and_skinned_extremity_glb_round_trips(self):
        blender=blender_path()
        if not blender or not Path(blender).is_file():
            self.skipTest("A Blender executable is required for mesh integration")
        with tempfile.TemporaryDirectory() as work:
            completed=subprocess.run([blender,"-b","--factory-startup","--python-exit-code","1","-P",__file__,
                                      "--","--fixture",work],capture_output=True,text=True)
            self.assertEqual(completed.returncode,0,completed.stdout[-2500:]+completed.stderr[-1500:])
            self.assertIn("STITCH_INTEGRATION_OK",completed.stdout)


if __name__=="__main__":
    if "--fixture" in sys.argv:
        blender_fixture(Path(sys.argv[-1]))
    else:
        unittest.main()
