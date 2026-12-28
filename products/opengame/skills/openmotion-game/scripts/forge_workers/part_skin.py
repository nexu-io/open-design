"""Attach an edited mesh to its original glTF skin and untouched animation buffers."""
import copy
import json
from pathlib import Path
import struct

import numpy as np
from mathutils import Matrix, Quaternion, Vector


def require(ok, why):
    if not ok:
        raise ValueError(why)


def unpack(path):
    raw = Path(path).read_bytes()
    length = struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20:20+length])
    start = 20 + length
    size, kind = struct.unpack_from("<I4s", raw, start)
    require(kind == b"BIN\0" and len(doc["buffers"]) == 1, "Expected one embedded binary buffer")
    return doc, raw[start+8:start+8+size]


def pack(path, doc, data):
    doc["buffers"][0]["byteLength"] = len(data)
    data.extend(b"\x00" * (-len(data) % 4))
    json_data = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode()
    json_data += b" " * (-len(json_data) % 4)
    with Path(path).open("wb") as f:
        f.write(struct.pack("<4sIII4s", b"glTF", 2, 28+len(json_data)+len(data), len(json_data), b"JSON"))
        f.write(json_data)
        f.write(struct.pack("<I4s", len(data), b"BIN\0"))
        f.write(data)


def accessor(doc, buf, idx):
    a = doc["accessors"][idx]
    require("sparse" not in a, "Sparse joint or position data unsupported")
    fmt = {5121:"u1",5123:"<u2",5125:"<u4",5126:"<f4"}[a["componentType"]]
    dtype = np.dtype(fmt)
    count = {"SCALAR":1,"VEC3":3,"VEC4":4,"MAT4":16}[a["type"]]
    v = doc["bufferViews"][a["bufferView"]]
    start = v.get("byteOffset",0)+a.get("byteOffset",0)
    stride = v.get("byteStride",count*dtype.itemsize)
    return np.ndarray((a["count"],count),dtype=dtype,buffer=buf,offset=start,strides=(stride,dtype.itemsize))


def frames(doc):
    nodes = doc["nodes"]
    parent = {child:i for i,node in enumerate(nodes) for child in node.get("children",[])}
    cache = {}
    def world(i):
        if i in cache:
            return cache[i]
        n = nodes[i]
        if "matrix" in n:
            local = np.array(n["matrix"]).reshape(4,4).T
        else:
            q = n.get("rotation",[0,0,0,1])
            local = np.array(Matrix.LocRotScale(
                Vector(n.get("translation",[0,0,0])),Quaternion((q[3],*q[:3])),Vector(n.get("scale",[1,1,1]))))
        cache[i] = world(parent[i]) @ local if i in parent else local
        return cache[i]
    return world


def binding(doc, buf, name, bone):
    chosen = [n for n in doc["nodes"] if "mesh" in n and "skin" in n and (name is None or n.get("name") == name)]
    require(len(chosen)==1, "Select one named skinned mesh node for base_bone")
    n = chosen[0]
    require(sum(m.get("mesh")==n["mesh"] for m in doc["nodes"])==1,
            "A shared skinned mesh cannot be independently replaced")
    require(len(doc["skins"])==1, "base_bone supports one armature")
    skin = doc["skins"][n["skin"]]
    joints = skin["joints"]
    names = [doc["nodes"][j].get("name") for j in joints]
    require(all(names) and len(set(names))==len(names), "Skin joints need unique names")
    require(bone in names, f"base_bone {bone!r} is absent from the selected original skin")
    ibm = np.repeat(np.eye(4)[None],len(joints),axis=0)
    if "inverseBindMatrices" in skin:
        ibm = accessor(doc,buf,skin["inverseBindMatrices"]).reshape(-1,4,4).transpose(0,2,1)
    world = frames(doc)
    matrices = np.array([world(j) @ m for j,m in zip(joints,ibm)])
    require(len(matrices)==len(joints) and np.isfinite(matrices).all() and
            np.allclose(matrices, matrices[0], rtol=5e-5, atol=1e-4),
            "Skin neutral transforms must represent a common bind pose; place landmarks on the rest asset")
    require(abs(np.linalg.det(matrices[0][:3,:3]))>1e-8,"Singular skin bind transform")
    return n["mesh"], names, matrices[0]


def import_resources(dst, src, data, source_bytes):
    """Append glTF resources and renumber references in the edited material graph."""
    tables = ("bufferViews","accessors","samplers","images","textures","materials")
    offsets = {key:len(dst.get(key,[])) for key in tables}
    data.extend(b"\x00"*(-len(data)%4))
    offset = len(data)
    data.extend(source_bytes)

    def texture_slots(value):
        if isinstance(value,dict):
            for key,item in value.items():
                if key.endswith("Texture") and isinstance(item,dict) and "index" in item:
                    item["index"] += offsets["textures"]
                else:
                    texture_slots(item)
        elif isinstance(value,list):
            for item in value:
                texture_slots(item)

    for key in tables:
        for original in src.get(key,[]):
            item=copy.deepcopy(original)
            if key=="bufferViews":
                require(item.get("buffer",0)==0 and not item.get("extensions"),"Unsupported compressed staging buffer")
                item["byteOffset"]=offset+item.get("byteOffset",0)
            elif key=="accessors":
                require("sparse" not in item,"Unsupported sparse staging accessor")
                item["bufferView"]+=offsets["bufferViews"]
            elif key=="images":
                item["bufferView"]+=offsets["bufferViews"]
            elif key=="textures":
                if "source" in item: item["source"]+=offsets["images"]
                if "sampler" in item: item["sampler"]+=offsets["samplers"]
                for extension in item.get("extensions",{}).values():
                    if "source" in extension: extension["source"]+=offsets["images"]
            elif key=="materials":
                texture_slots(item)
            dst.setdefault(key,[]).append(item)
    for tag in ("extensionsUsed","extensionsRequired"):
        if src.get(tag):
            dst[tag]=sorted(set(dst.get(tag,[]))|set(src[tag]))
    return offsets


def transplant(original, temporary, output, node, bone):
    doc, orig_bytes = unpack(original)
    staged, staged_bytes = unpack(temporary)
    mesh_id, joints, bind = binding(doc,orig_bytes,node,bone)
    new_id, new_joints, new_bind = binding(staged,staged_bytes,None,bone)
    require(np.allclose(bind,new_bind,rtol=5e-5,atol=1e-4),
            "Staging exporter changed the bind coordinate frame; original rig is preserved by aborting")
    mesh = copy.deepcopy(staged["meshes"][new_id])
    remap = np.array([joints.index(n) if n in joints else -1 for n in new_joints])
    binary = bytearray(staged_bytes)
    seen = set()
    for p in mesh["primitives"]:
        attrs = p["attributes"]
        require("JOINTS_0" in attrs and "WEIGHTS_0" in attrs,"Output lost skin weights")
        for k,idx in attrs.items():
            if not k.startswith("JOINTS_") or idx in seen:continue
            seen.add(idx)
            values = accessor(staged,binary,idx)
            weights = accessor(staged,binary,attrs[k.replace("JOINTS_","WEIGHTS_")])
            new = remap[values]
            require(np.all(new[weights>0]>=0),"An influence does not belong to the original skin")
            require(new.max()<=np.iinfo(values.dtype).max,"Original joint index exceeds staging precision")
            values[:]=np.maximum(new,0)
    data=bytearray(orig_bytes[:doc["buffers"][0]["byteLength"]])
    offsets = import_resources(doc,staged,data,binary)
    for p in mesh["primitives"]:
        p["attributes"]={k:v+offsets["accessors"] for k,v in p["attributes"].items()}
        if "indices" in p:p["indices"]+=offsets["accessors"]
        if "material" in p:p["material"]+=offsets["materials"]
    # Keep the original mesh identity, nodes, hierarchy, skins, clips and their
    # exact binary accessors. Only this mesh's draw primitives need replacing.
    doc["meshes"][mesh_id]["primitives"] = mesh["primitives"]
    pack(output,doc,data)
