# Material and asset decisions

| Symptom in the shot | A discriminating test | Useful change |
| --- | --- | --- |
| Bare metal looks like flat paint | Rotate a broad white card near the reflected direction. Look for a highlight moving around the edge. | Give the metal a shaped reflection source and a small physical bevel. Mark exposed conductor separately from dielectric lacquer or oxidized areas. |
| Cloth reads as polished plastic | Hold exposure and compare the sleeves with coat and sheen disabled under a grazing light. | Choose a broad roughness response for the textile body. Reserve sharper reflections for embroidery or fasteners; raise sheen only if fibers in the reference visibly lift at grazing angles. Use a weave-scale normal that recedes at the wide shot. |
| Porcelain or skin looks waxy | Check the specular shape before increasing subsurface scattering. Compare ears/thin edges or glaze at one consistent scale. | Separate the surface highlight from pigment; set scattering distance against model units. Preserve variation around the mouth, knuckles and other material transitions. |
| A wet floor looks like a mirror sheet | Inspect a glancing angle and the transition between dry and wet regions. | Vary roughness by wetness and traffic; retain substrate color and some normal relief. Wet gaps and chipped edges can respond differently to the same light. |
| Texture detail shimmers or looks uniformly scratched | Compare wide, close and one moving shot. Check the repeating unit against a known measurement. | Size the texture in physical units, restrict wear to likely contact zones and filter detail finer than a screen pixel. Reserve silhouette-changing features for geometry. |

The included 17 cm enamel canister is an original, meter-scaled example with separate enamel, bare brass and inlay materials. Replace it with your own subject when building a new scene.

For a scan, match a scale cue in the supplier's asset, for example a 2 m square swatch on a 4 m wall repeats twice. Prefer a consistent albedo, roughness and normal set from the same scan. Good sources include a project's existing library and [Poly Haven](https://polyhaven.com/textures). Keep a source and license note for materials you actually use. For offline delivery, pack image textures or supply their relative paths. Fully procedural materials remain editable in Blender; bake any part needed by a glTF viewer that cannot reproduce those nodes.

### Attach local maps

The starter keeps imported material assignments. To replace specific channels on an existing, directly connected Principled material, pass `--materials materials.json`. Keys are exact material names. Relative paths resolve beside the JSON.

```json
{
  "Woven fabric": {
    "color": "maps/fabric-base.png",
    "normal_gl": "maps/fabric-normal-gl.png",
    "orm": "maps/fabric-orm.png"
  }
}
```

Color maps are sRGB. Roughness, metallic and tangent normals are data. The normal input expects OpenGL tangent orientation and a suitable UV map. With a DirectX normal convert its green channel once. ORM packs occlusion in red, roughness in green and metallic in blue. The helper wires green and blue to the shader and leaves baked occlusion separate from Cycles illumination. Separate grayscale `roughness` and `metallic` maps can replace ORM. Packed ORM input assumes unit roughness and metalness factors; reapply any authored non-unit factors if needed. Choose the object's UV repetition and inspect its seams. Layered or procedural shaders can be edited in Blender without replacing their node trees.

[Blender Principled BSDF](https://docs.blender.org/manual/en/4.4/render/shader_nodes/shader/principled.html) · [Three.js material properties](https://threejs.org/docs/pages/MeshStandardMaterial.html)
