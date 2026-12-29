# Rebuild one part of a mesh

Use a local geometry patch when the silhouette or topology is wrong, for example when fingers have fused or a finial is missing. Use calibrated texture fusion when the shape is already correct.

## Reference views

Frame the part so it occupies most of the image. Include an overlap past the intended seam in every view. For a hand this means the wrist and some forearm. Keep the same hand, grip, finger lengths and camera scale. For a grasped object, keep a contextual copy showing the grip and mask the object out of the *generation* images so it does not become part of the hand.

Prefer front, back and at least one side for complicated occlusion. Add the other side when it resolves fingertips or deep recesses. A three-quarter reference helps inspect the thumb and the gaps between fingers. Feed the labeled canonical directions to Hunyuan; keep arbitrary oblique views for inspection. One image can generate a candidate, with its unseen surfaces inferred. Enlarging crops from the same picture adds no unseen geometry. The device plan reports which views its engine actually uses.

For a left hand, for example, choose the palm as the front. Place the back camera directly opposite, then rotate the camera a quarter turn to each side for the thumb and little finger. Keep the wrist at the same image edge, use the same orthographic scale, and label the two side files according to their actual camera positions. A mirrored palm repeats a surface that the model has already seen.

## Generate, fit and join

To check a proposed cut before spending time on reconstruction, export the selected region on the original mesh. Orange marks the faces to replace. Rotate the preview to check the far side. For example, on a helmet horn, the tip should be orange and the helmet should stay gray. This preview needs only the base mesh and the `collar` settings below, plus the mesh and bone selection when applicable.

```sh
python3 scripts/local_3d_patch.py character.glb region-preview.glb --placement detail/fit.json --preview-region
```

Generate and inspect a donor from the cropped references, or supply an existing static GLB. Use the matching landmarks and collar below to join the part.

```sh
python3 scripts/local_3d_generate.py detail/front.png detail/part.glb \
  --back detail/back.png --left detail/left.png
python3 scripts/local_3d_patch.py character.glb character-patched.glb \
  --donor detail/part.glb --placement detail/fit.json
```

In Blender record at least three corresponding, non-collinear landmarks from the two imported assets in **Blender world metres, Z up**. Use asymmetric features spread around the overlap so the part cannot twist or flip. Set the collar on the base at the intended seam. Its normal points toward the original part to discard. The radius encloses that seam on this side of the body. The positive band is the separation between the two cut planes, bridged when joining. Adapt these illustrative coordinates to the actual assets.

```json
{
  "landmarks": {
    "base": [[0.30, 0.00, 0.90], [0.26, 0.04, 0.90], [0.25, 0.00, 1.00]],
    "patch": [[0.05, 0.00, 0.00], [0.01, 0.04, 0.00], [0.00, 0.00, 0.10]]
  },
  "collar": {"center": [0.25, 0.00, 0.90], "normal": [0, 0, 1], "radius": 0.07, "band": 0.006},
  "max_landmark_error": 0.01
}
```

Use optional `base_object` and `patch_object` names to select meshes in multi-object GLBs. The inferred transform translates, rotates and uniformly scales the donor. Inspect the joined ring, the original surrounding material and a view held out of reconstruction. For hands, check both silhouettes, an opposing thumb and contact with the handle.

For a repeatable setup with known donor coordinates, use one command. `--keep-donor` retains the generated part for inspection or a revised fit. `--plan` prints the device choice without running inference.

```sh
python3 scripts/local_3d_patch.py character.glb character-patched.glb \
  --placement detail/fit.json --front detail/front.png --back detail/back.png \
  --left detail/left.png --keep-donor detail/new-part.glb
```

The join requires one closed attachment ring and a static donor. For a character with one existing skin, select the skinned mesh with `base_object`, add `"base_bone": "Wrist.R"` with the actual bone name, and record landmarks in its bind pose. The donor follows that bone. The body retains its existing joint weights and animation clips. Check the result in motion. A hand that must open and close needs separate finger weights and articulation.
