"""Verify the CAD-derived model geometry, hinge, colours and embedded assets."""
from collections import Counter
from pathlib import Path
import gzip
import json
import re
import struct

root=Path(__file__).resolve().parent.parent

def load(path):
    b=path.read_bytes()
    assert struct.unpack_from('<II',b)[0:2]==(0x46546c67,2)
    n=struct.unpack_from('<I',b,12)[0]
    return json.loads(b[20:20+n]), b[28+n:]

def read(doc,buffer,index):
    a=doc['accessors'][index];v=doc['bufferViews'][a['bufferView']]
    fmt='<'+{5126:'f',5125:'I',5123:'H',5121:'B'}[a['componentType']]*{'SCALAR':1,'VEC3':3}[a['type']]
    start=v.get('byteOffset',0)+a.get('byteOffset',0)
    stride=v.get('byteStride',struct.calcsize(fmt))
    return [struct.unpack_from(fmt,buffer,start+i*stride) for i in range(a['count'])]

def triangles(doc,buffer,mesh):
    result=[]
    for p in mesh['primitives']:
        pos=read(doc,buffer,p['attributes']['POSITION'])
        norms=read(doc,buffer,p['attributes']['NORMAL'])
        indices=[i[0] for i in read(doc,buffer,p['indices'])]
        for start in range(0,len(indices),3):
            result.append(tuple(component for i in indices[start:start+3] for component in pos[i]+norms[i]))
    return Counter(result)

old,old_buffer=load(root/'visualization/source/smart-bin-original.glb')
new,new_buffer=load(root/'visualization/dist/smart-bin-red.glb')
assert len(old['nodes'])==len(new['nodes'])
for a,b in zip(old['nodes'],new['nodes']):
    for key in ['name','children','translation','rotation','scale','mesh']:
        assert a.get(key)==b.get(key),(a['name'],key)
count=0
for a,b in zip(old['meshes'],new['meshes']):
    assert a['name']==b['name']
    before=triangles(old,old_buffer,a);after=triangles(new,new_buffer,b)
    assert before==after,a['name']
    count+=sum(before.values())
print(f'PASS all {count} triangles, normals, named parts and transforms preserved exactly')
flap=next(n for n in new['nodes'] if n['name']=='Flap' and 'children' in n)
assert flap['translation']==[0,.191,-.039] and len(flap['children'])==3
print('PASS supplied flap hinge and moving horn assembly preserved')

def linear(hex_colour):
    c=[int(hex_colour[i:i+2],16)/255 for i in (1,3,5)]
    return [v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4 for v in c]+[1]

for m in new['meshes']:
    name=m['name']
    body=name in ['Base','Back wall','Front wall','Left wall','Right wall'] or name.startswith('Cardboard panel')
    lid=name in ['Lid plate','Sensor attachment','Flap']
    if body or lid:
        expected=linear('#d42b32' if body else '#15171b')
        for p in m['primitives']:
            actual=new['materials'][p['material']]['pbrMetallicRoughness']['baseColorFactor']
            assert all(abs(a-b)<1e-8 for a,b in zip(expected,actual)),name
print('PASS red body and black lid, attachment and flap materials')

header=(root/'esp32_smart_bin/bin_assets.h').read_text()
for name,filename in [('BIN_VIEW_JS','bin-view.js'),('BIN_MODEL_GLB','smart-bin-red.glb')]:
    nums=re.search(r'const uint8_t '+name+r'\[\] PROGMEM = \{(.*?)\};',header,re.S).group(1)
    data=bytes(map(int,re.findall(r'\d+',nums)))
    assert data==(root/'visualization/dist'/f'{filename}.gz').read_bytes()
    assert gzip.decompress(data)==(root/'visualization/dist'/filename).read_bytes()
print('PASS both embedded gzip assets decompress to the exact viewer and model')
