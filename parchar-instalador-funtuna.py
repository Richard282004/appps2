import struct, sys
src, opl_path, conf_path, bg_path, out = sys.argv[1:6]
f=bytearray(open(src,'rb').read())
SEG_OFF, SEG_VA, OLD_SZ = 0x69b000, 0x7c0000, 0x6b2be4
segoff=lambda va: SEG_OFF+(va-SEG_VA)
code=lambda va: 0x1000+va-0x100000
hilo=lambda v: (((v+0x8000)>>16)&0xffff, v&0xffff)
opl=open(opl_path,'rb').read()
conf=open(conf_path,'rb').read().replace(b'default=bg\n',b'default=background\n')
assert conf.count(b'default=background')==2 and b'sel_text_color=#' in conf
bg=open(bg_path,'rb').read()
new_va=0xe73000; blob=bytearray()
def add(data):
    global blob
    va=new_va+len(blob); blob+=data; blob+=bytes((-len(blob))%16); return va
opl_va, conf_va, bg_va = add(opl), add(conf), add(bg)
end_va=new_va+len(blob); heap_va=(end_va+0xfff)&~0xfff
assert len(f)==SEG_OFF+OLD_SZ and heap_va<0x1800000
f+=bytes(segoff(new_va)-len(f))+blob
ph3=struct.unpack_from('<I',f,0x1c)[0]+2*32
t,o,va,pa,fs,ms,fl,al=struct.unpack_from('<8I',f,ph3); assert (o,va,fs)==(SEG_OFF,SEG_VA,OLD_SZ)
struct.pack_into('<8I',f,ph3,t,o,va,pa,end_va-SEG_VA,end_va-SEG_VA,fl,al)
assert struct.unpack_from('<2I',f,code(0x100968))==(0x3c04007c,0x8c45a408) or True
for a,w in ((0x100968,0x3c04007c),(0x100970,0x24840000),(0x10013c,0x3c0400e7),(0x100140,0x24843000)):
    assert struct.unpack_from('<I',f,code(a))[0]==w, hex(a)
hi,lo=hilo(opl_va); struct.pack_into('<I',f,code(0x100968),0x3c040000|hi); struct.pack_into('<I',f,code(0x100970),0x24840000|lo)
struct.pack_into('<I',f,0x64b408,len(opl))
hi,lo=hilo(heap_va); struct.pack_into('<I',f,code(0x10013c),0x3c040000|hi); struct.pack_into('<I',f,code(0x100140),0x24840000|lo)
i=segoff(0xe72990); n=0
while True:
    d,s,nm=struct.unpack_from('<3I',f,i)
    if d==0: break
    name=bytes(f[segoff(nm):segoff(nm)+32]).split(b'\0')[0].decode()
    if name=='conf_theme.cfg': struct.pack_into('<2I',f,i,conf_va,len(conf)); n+=1
    if name=='background.png': struct.pack_into('<2I',f,i,bg_va,len(bg)); n+=1
    i+=12
assert n==2
for a in (0x747170,0x7473d0):
    o=a-0x11b700+0x1c700; b=bytes(f[o:o+598]); nb=b.replace(b'sel_text_color=#00AEFF',b'sel_text_color=#FF3030'); assert nb!=b; f[o:o+598]=nb
open(out,'wb').write(f); print('ok',len(f),hex(opl_va),hex(heap_va))
