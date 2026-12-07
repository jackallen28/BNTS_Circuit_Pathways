"""Recolour and losslessly consolidate the supplied GLB for the ESP32 website.

Geometry, normals, node transforms, named parts and flap pivot are preserved.
Primitives sharing a material within each mesh are merged and identical
position/normal pairs are welded. No decimation or geometry approximation.
"""
from pathlib import Path
import hashlib
import json
import struct

root = Path(__file__).resolve().parent
source = (root / 'source/smart-bin-original.glb').read_bytes()
json_size = struct.unpack_from('<I', source, 12)[0]
doc = json.loads(source[20:20 + json_size])
bin_start = 20 + json_size + 8
binary = source[bin_start:]

def accessor(index):
    a = doc['accessors'][index]
    view = doc['bufferViews'][a['bufferView']]
    comp = {5126:'f', 5123:'H', 5125:'I', 5121:'B'}[a['componentType']]
    size = {'SCALAR':1, 'VEC3':3}[a['type']]
    fmt = '<' + comp * size
    step = view.get('byteStride', struct.calcsize(fmt))
    start = view.get('byteOffset', 0) + a.get('byteOffset', 0)
    return [struct.unpack_from(fmt, binary, start + n * step) for n in range(a['count'])]

out = bytearray()
views, accessors, meshes = [], [], []

def add(values, comp, kind, target):
    while len(out) % 4:
        out.append(0)
    start = len(out)
    fmt = '<' + {5126:'f', 5125:'I'}[comp] * len(values[0])
    for value in values:
        out.extend(struct.pack(fmt, *value))
    view = len(views)
    views.append({'buffer':0, 'byteOffset':start, 'byteLength':len(out)-start, 'target':target})
    a = {'bufferView':view, 'componentType':comp, 'count':len(values), 'type':kind}
    if kind == 'VEC3':
        a['min'] = [min(v[i] for v in values) for i in range(3)]
        a['max'] = [max(v[i] for v in values) for i in range(3)]
    accessors.append(a)
    return len(accessors)-1

def linear(hex_colour):
    srgb = [int(hex_colour[i:i+2], 16)/255 for i in (1,3,5)]
    return [c/12.92 if c <= .04045 else ((c+.055)/1.055)**2.4 for c in srgb] + [1]

materials = doc['materials']
for m in materials:
    m['pbrMetallicRoughness'].update(metallicFactor=0, roughnessFactor=.72)
red = len(materials)
materials.append({'name':'Red body', 'pbrMetallicRoughness':{'baseColorFactor':linear('#d42b32'), 'metallicFactor':0, 'roughnessFactor':.65}, 'doubleSided':True})
black = len(materials)
materials.append({'name':'Black lid and flap', 'pbrMetallicRoughness':{'baseColorFactor':linear('#15171b'), 'metallicFactor':0, 'roughnessFactor':.6}, 'doubleSided':True})

for mesh in doc['meshes']:
    name = mesh['name']
    is_body = name in ['Base', 'Back wall', 'Left wall', 'Right wall', 'Front wall'] or name.startswith('Cardboard panel')
    is_lid = name in ['Lid plate', 'Sensor attachment', 'Flap']
    groups = {}
    for prim in mesh['primitives']:
        assert prim.get('mode',4) == 4
        assert set(prim['attributes']) == {'POSITION','NORMAL'}
        mat = red if is_body else black if is_lid else prim['material']
        groups.setdefault(mat, []).append(prim)
    result = []
    for mat, primitives in groups.items():
        positions, normals, indices, seen = [], [], [], {}
        for prim in primitives:
            p = accessor(prim['attributes']['POSITION'])
            n = accessor(prim['attributes']['NORMAL'])
            for (old_index,) in accessor(prim['indices']):
                key = p[old_index] + n[old_index]
                if key not in seen:
                    seen[key] = len(positions)
                    positions.append(p[old_index]); normals.append(n[old_index])
                indices.append((seen[key],))
        result.append({'attributes':{'POSITION':add(positions,5126,'VEC3',34962), 'NORMAL':add(normals,5126,'VEC3',34962)}, 'indices':add(indices,5125,'SCALAR',34963), 'material':mat, 'mode':4})
    meshes.append({'name':name, 'primitives':result})

for node in doc['nodes']:
    if node.get('name','').startswith('Cardboard panel'):
        node['extras'] = {'visualRole':'panel'}

doc.update(meshes=meshes, accessors=accessors, bufferViews=views, buffers=[{'byteLength':len(out)}])
doc['asset']['extras'] = {'source':'User supplied smart-bin.glb', 'sourceSHA256':hashlib.sha256(source).hexdigest(), 'processing':'Lossless primitive consolidation; red body; black lid/flap'}
j = json.dumps(doc, separators=(',',':')).encode()
j += b' ' * (-len(j) % 4)
out += b'\0' * (-len(out) % 4)
glb = struct.pack('<III',0x46546c67,2,12+8+len(j)+8+len(out)) + struct.pack('<II',len(j),0x4e4f534a)+j + struct.pack('<II',len(out),0x004e4942)+out
(root/'dist').mkdir(exist_ok=True)
(root/'dist/smart-bin-red.glb').write_bytes(glb)
print(f'Model: {len(source):,} → {len(glb):,} bytes; {sum(len(m["primitives"]) for m in meshes)} draw primitives; original geometry preserved')
