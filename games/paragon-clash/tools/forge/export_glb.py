# bpy: import a Poly Haven glTF, optionally decimate, shrink textures, export a compact GLB with WebP textures.
import bpy, sys
argv = sys.argv[sys.argv.index('--') + 1:]
src, dst, texsize, ratio = argv[0], argv[1], int(argv[2]), float(argv[3])
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
for o in bpy.context.scene.objects:
    if o.type == 'MESH' and ratio < 1 and len(o.data.vertices) > 3000:
        m = o.modifiers.new('dec', 'DECIMATE'); m.ratio = ratio
        bpy.context.view_layer.objects.active = o; bpy.ops.object.modifier_apply(modifier='dec')
for img in bpy.data.images:
    if img.size[0] > texsize: img.scale(texsize, texsize)
bpy.ops.export_scene.gltf(filepath=dst, export_format='GLB', export_image_format='WEBP', export_image_quality=82, export_apply=True, export_yup=True)
for o in bpy.context.scene.objects:
    if o.type == 'MESH': print('MESH', o.name, len(o.data.vertices))
