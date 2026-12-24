# Signed-distance helpers and meshing for the character kit (see kit.py).
import numpy as np
from skimage.measure import marching_cubes
from scipy.spatial.transform import Rotation as Rot
F=np.float32
def V(*a): return np.array(a,F)
def ln(v): return np.sqrt((v*v).sum(-1))
def smin(a,b,k): h=np.maximum(k-np.abs(a-b),0)/k; return np.minimum(a,b)-h*h*h*k/6
def smax(a,b,k): return -smin(-a,-b,k)
def cap(p,a,b,r1,r2=None):
    r2=r1 if r2 is None else r2; a=V(*a);b=V(*b);ba=b-a; t=np.clip(((p-a)@ba)/max(1e-9,ba@ba),0,1); return ln(p-a-t[:,None]*ba)-(r1+(r2-r1)*t)
def capt(p,a,b): a=V(*a);b=V(*b);ba=b-a; return ((p-a)@ba)/(ba@ba)
def ell(p,c,r): q=(p-V(*c)); r=V(*r); k0=ln(q/r); k1=ln(q/(r*r)); return k0*(k0-1)/np.maximum(k1,1e-6)
def rbox(p,c,h,r): q=np.abs(p-V(*c))-V(*h)+r; return ln(np.maximum(q,0))+np.minimum(q.max(-1),0)-r
def torus(p,c,R,r,ax=1): q=p-V(*c); o=[i for i in range(3) if i!=ax]; return np.hypot(np.hypot(q[:,o[0]],q[:,o[1]])-R,q[:,ax])-r
def poly(x,y,pts):
    pts=np.array(pts,F); d=np.full(x.shape,1e9,F); s=np.ones(x.shape,F); n=len(pts); j=n-1
    for i in range(n):
        e=pts[j]-pts[i]; wx=x-pts[i,0]; wy=y-pts[i,1]; t=np.clip((wx*e[0]+wy*e[1])/(e@e),0,1); d=np.minimum(d,(wx-e[0]*t)**2+(wy-e[1]*t)**2)
        c1=y>=pts[i,1]; c2=y<pts[j,1]; c3=e[0]*wy>e[1]*wx; f=(c1&c2&c3)|(~c1&~c2&~c3); s=np.where(f,-s,s); j=i
    return s*np.sqrt(d)
_rng=np.random.default_rng(3); _N=_rng.random((32,32,32)).astype(F)
def noise(p,f):
    q=p*f; i=np.floor(q).astype(int); u=q-i; u=u*u*(3-2*u); o=0
    for dx in (0,1):
        for dy in (0,1):
            for dz in (0,1):
                w=(u[:,0] if dx else 1-u[:,0])*(u[:,1] if dy else 1-u[:,1])*(u[:,2] if dz else 1-u[:,2]); o=o+w*_N[(i[:,0]+dx)&31,(i[:,1]+dy)&31,(i[:,2]+dz)&31]
    return (o*2-1).astype(F)
def mesh(f,lo,hi,s,chunk=2_000_000,tris=None):
    lo=np.array(lo,F);hi=np.array(hi,F);n=np.ceil((hi-lo)/s).astype(int)+1
    # coarse pass then only evaluate cells near the surface
    ax=[lo[i]+np.arange(n[i],dtype=F)*s for i in range(3)]; c=4
    cx=[a[::c] for a in ax]; G=np.stack(np.meshgrid(*cx,indexing='ij'),-1).reshape(-1,3); D=f(G).reshape([len(a) for a in cx])
    full=np.repeat(np.repeat(np.repeat(D,c,0),c,1),c,2)[:n[0],:n[1],:n[2]].copy()
    near=np.abs(full)<s*c*2.6; idx=np.argwhere(near); P=np.stack([ax[i][idx[:,i]] for i in range(3)],-1); out=np.concatenate([f(P[i:i+chunk]) for i in range(0,len(P),chunk)]) if len(P) else np.zeros(0)
    full[near]=out
    if full.min()>=0 or full.max()<=0:
        import sys; raise ValueError('empty surface',sys._getframe(1).f_lineno,full.min(),full.max())
    v,t,_,_=marching_cubes(full,0,spacing=(s,s,s)); v=v.astype(F)+lo
    out=[]
    for n_ in tris:
        v2,t2=v,t
        if len(t)>n_:
            import fast_simplification as fs; v2,t2=fs.simplify(v,t.astype(np.int32),target_count=int(n_),agg=4); v2=v2.astype(F); t2=np.asarray(t2)
        out.append(finish(f,v2,t2,s))
    return out
def finish(f,v,t,s):
    e=s*.7; N=np.stack([f(v+V(e,0,0))-f(v-V(e,0,0)),f(v+V(0,e,0))-f(v-V(0,e,0)),f(v+V(0,0,e))-f(v-V(0,0,e))],-1); N/=np.maximum(ln(N),1e-9)[:,None]
    a,b,d=v[t[:,0]],v[t[:,1]],v[t[:,2]]; fn=np.cross(b-a,d-a); flip=(fn*N[t[:,0]]).sum(-1)<0; t=t.copy(); t[flip]=t[flip][:,::-1]
    return v,N.astype(F),t.astype(np.uint32)
def hexc(h): c=np.array([int(h[i:i+2],16)/255 for i in (1,3,5)]); return (np.where(c<.04045,c/12.92,((c+.055)/1.055)**2.4)).astype(F)
def mix(a,b,t): t=np.clip(t,0,1)[:,None]; return a*(1-t)+b*t
def sst(a,b,x): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
