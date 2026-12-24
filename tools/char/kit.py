#!/usr/bin/env python3
"""Sculpts the character kit and writes public/models/people.bin.

Every piece is a signed-distance sculpt in one shared rest pose: metres, facing -z, y up,
+x is the character's right hand, arms held ABD radians out from the body. Each vertex carries
a colour slot (0 = fixed colour, 1.. = skin, hair, hat, top, bottoms, shoes), a tint, roughness,
metalness and up to four bone weights, so src/player/CharacterKit.ts can recolour and merge
the chosen pieces into a single skinned mesh.

  pip install numpy scipy scikit-image fast-simplification
  python3 tools/char/kit.py            # all pieces
  python3 tools/char/kit.py head tee   # only these, merged into the existing file
"""
import sys, os, json, struct, gzip
from concurrent.futures import ProcessPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sdf import *
from scipy.interpolate import PchipInterpolator as PC

OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','public','models','people.bin')
FIX,SKIN,HAIR,HAT,TOP,BOT,SHOE,BROW=range(8)
BONES=['hips','torso','head','armUR','armLR','armUL','armLL','legUR','legLR','legUL','legLL']
ABD=.60; HIP=.92
P0=V(0,HIP,0); SH=V(.195,HIP+.462,.010); HC=V(0,HIP+.735,-.012); LEN_U,LEN_L=.27,.26
LX,KNEE=.10,.48
ca,sa=np.cos(ABD),np.sin(ABD)
def q_(p): return p-P0
def mx(p): return np.stack([np.abs(p[:,0]),p[:,1],p[:,2]],-1)
def arm(p):
    """mirrored arm frame: origin at the shoulder, -y down the arm, x outward"""
    m=mx(p)-SH; return np.stack([m[:,0]*ca+m[:,1]*sa,-m[:,0]*sa+m[:,1]*ca,m[:,2]],-1)
def unarm(a): a=np.asarray(a,F); return np.array([a[0]*ca-a[1]*sa,a[0]*sa+a[1]*ca,a[2]],F)+SH

# ------------------------------------------------------------------ weights
def w_rigid(b):
    def f(p): w=np.zeros((len(p),11),F); w[:,b]=1; return w
    return f
def w_top(p,skirt=.55):
    w=np.zeros((len(p),11),F); q=q_(p); a=arm(p); r=np.hypot(a[:,0],a[:,2])
    wa=sst(.045,-.085,a[:,1])*sst(.165,.095,np.maximum(r,-a[:,0]*1.25)); we=sst(-LEN_U+.045,-LEN_U-.045,a[:,1])*wa
    t=sst(-.02,.10,q[:,1]); R=p[:,0]>0
    w[:,3]=np.where(R,wa-we,0); w[:,4]=np.where(R,we,0); w[:,5]=np.where(R,0,wa-we); w[:,6]=np.where(R,0,we)
    w[:,1]=(1-wa)*t; w[:,0]=(1-wa)*(1-t); s=sst(HIP+.01,HIP-.14,p[:,1])*skirt*(1-wa); r=sst(-.09,.09,p[:,0]); w*=(1-s)[:,None]; w[:,7]+=s*r; w[:,9]+=s*(1-r); return w
def w_leg(p):
    w=np.zeros((len(p),11),F); l=sst(HIP+.045,HIP-.115,p[:,1]); k=sst(KNEE+.055,KNEE-.055,p[:,1]); r=sst(-.035,.035,p[:,0])
    w[:,7]=l*(1-k)*r; w[:,8]=l*k*r; w[:,9]=l*(1-k)*(1-r); w[:,10]=l*k*(1-r); w[:,0]=1-l; return w
def w_coat(p): return w_top(p,.62)
def w_head(p):
    w=np.zeros((len(p),11),F); t=sst(HIP+.535,HIP+.625,p[:,1]); w[:,2]=t; w[:,1]=1-t; return w

# ------------------------------------------------------------------ colour helpers: (tint, slot)
def T_(slot,amp=.10,f=11,base=1.): return lambda v,n:(np.repeat((base*(1+amp*noise(v,f)))[:,None],3,1),slot)
def C_(h,amp=.06,f=14): return lambda v,n:(hexc(h)[None]*(1+amp*noise(v,f))[:,None],FIX)

PARTS={}   # name -> function returning a list of layers
def part(name):
    def d(f): PARTS[name]=f; return f
    return d
def L(f,lo,hi,vox,tris,col,rough=.85,metal=0.,w=None,mask=None): return dict(f=f,lo=lo,hi=hi,vox=vox,tris=tris,col=col,rough=rough,metal=metal,w=w,mask=mask)

# ------------------------------------------------------------------ body forms
_ys=[-.12,0,.12,.28,.40,.47,.53,.60]
_pw=PC(_ys,[.158,.160,.150,.183,.205,.194,.140,.072]); _pd=PC(_ys,[.115,.115,.105,.125,.132,.120,.092,.07]); _pz=PC(_ys,[0,0,0,-.006,-.002,.008,.012,.012])
def trunk(q,o=0.):
    y=np.clip(q[:,1],-.12,.60); w=_pw(y).astype(F)+o; d=_pd(y).astype(F)+o
    x=q[:,0]/w; z=(q[:,2]-_pz(y).astype(F))/d; r=(np.abs(x)**2.5+np.abs(z)**2.5)**(1/2.5); return (r-1)*np.minimum(w,d)*.82
def folds(a,c,w,n,amp,ph=0): return amp*np.exp(-((a[:,1]-c)/w)**2)*np.sin((a[:,1]*n+noise(a+ph,9.)*1.5)*6.283)
def sleeves(p,ru=.072,re=.060,rw=.050,end=-LEN_U-LEN_L*.93,amp=1.):
    a=arm(p); E=(0,-LEN_U,0); up=cap(a,(0,0,0),E,ru,re); d=up
    if end<-LEN_U: d=smin(up,cap(a,E,(0,min(end,-LEN_U-.02),0),re,rw),.018)
    d=d+amp*(folds(a,-LEN_U,.05,22,.0055,4)+folds(a,end+.05,.05,26,.004,6)+folds(a,-.02,.05,20,.0035,8)); return smax(d,end-a[:,1],.010)
def top(p,o,hem,neck=.555,**k):
    q=q_(p); f=.0035*np.sin((q[:,1]*17+noise(q,6)*1.3)*6.283)*np.exp(-((q[:,1]-.12)/.10)**2)+.0045*noise(q,8)
    m=mx(p); b=smin(trunk(q,o),np.maximum(cap(m,(LX-.005,HIP-.02,0),(LX+.004,KNEE,-.008),.096+o,.070+o),q[:,1]-.04),.045)
    t=smax(smax(b+f,hem-q[:,1],.012),q[:,1]-neck,.03); return smin(t,sleeves(p,**k),.035)
LOB,HIB=V(-.62,HIP-.20,-.27),V(.62,HIP+.66,.27)
def cuffs(p,r,c=-LEN_U-LEN_L*.86,h=.018): a=arm(p); return smax(np.hypot(a[:,0],a[:,2])-r,np.abs(a[:,1]-c)-h,.007)
def neckcut(q,r=.105,y=.585): return r-np.hypot(q[:,0]*1.05,q[:,1]-y)
def onfront(q,pl,t0,t1,k=.006): return np.maximum(smax(smax(poly(np.abs(q[:,0]),q[:,1],pl),trunk(q,t1),k),-trunk(q,t0),.003),q[:,2]+.02)
def fbox(c,h): return P0+V(*c)-V(*h),P0+V(*c)+V(*h)
def buttons(ys,o,x=0.,r=.011,col='#2a1d15'):
    def f(p):
        q=q_(p); d=np.full(len(p),9.,F)
        for y in ys: z=-(_pd(y)+o)+_pz(y); d=np.minimum(d,ell(q,(x,y,z-.001),(r,r,.006)))
        return d
    lo,hi=fbox((x,(min(ys)+max(ys))/2,-.15),(.04,(max(ys)-min(ys))/2+.04,.06)); return L(f,lo,hi,.0028,(60*len(ys),30*len(ys)),C_(col),.4,0,w_top)

# ------------------------------------------------------------------ tops
def openw(y): return np.interp(y,[.0,.10,.30,.42,.50,.56],[.075,.066,.062,.075,.092,.10])
def shirt(col): return L(lambda p:np.maximum(np.maximum(np.abs(p[:,0])-.125,q_(p)[:,1]-.60),np.maximum(smax(smax(trunk(q_(p),.004+.004*noise(q_(p),11)),np.abs(q_(p)[:,1]-.30)-.27,.01),neckcut(q_(p)),.012),q_(p)[:,2]-.0)),*fbox((0,.30,-.05),(.24,.34,.16)),.007,(900,200),col,.9,0,w_rigid(1))
def lea(v,n): return (np.repeat((1+.22*noise(v,10)+.55*sst(.3,1,noise(v,16)+.4*n[:,1]))[:,None],3,1),TOP)
@part('leather')
def _():
    HEM=.03
    def body(p):
        q=q_(p); d=top(p,.024,HEM); d=np.maximum(d,-np.where(arm(p)[:,1]>-.02,trunk(q,-.012),trunk(q,-.012))); return smax(d,-np.maximum(np.abs(q[:,0])-openw(q[:,1]),q[:,2]+.02),.008)
    LAP=[(.060,.250),(.150,.395),(.128,.425),(.150,.445),(.118,.525),(.070,.50),(.066,.40)]
    def collar(p):
        q=q_(p); yy=q[:,1]-.10*np.clip(-q[:,2]/.2,-.5,.6); R=np.hypot(q[:,0],(q[:,2]-.012)*1.08); return smax(smax(np.abs(R-(.094+.36*np.clip(yy-.50,0,.12)))-.0095,np.abs(yy-.553)-.044,.012),-(q[:,2]+.055-.25*np.clip(yy-.53,0,.1)),.012)
    def band(p): q=q_(p); return smax(smax(trunk(q,.034),-trunk(q,.012),.004),smax(np.abs(q[:,1]-HEM-.022)-.026,-(np.maximum(np.abs(q[:,0])-.075,q[:,2]+.02)),.006),.008)
    def zips(p):
        q=q_(p); s=trunk(q,.026); y=q[:,1]; d=np.maximum(np.abs(np.abs(q[:,0])-openw(y)-.006)-.0050,np.abs(s)-.006); d=np.maximum(d,np.abs(y-.17)-.095)
        z=poly(np.abs(q[:,0]),y,[(.100,.235),(.150,.165),(.158,.171),(.108,.241)]); d=np.minimum(d,np.maximum(z,np.abs(s)-.006)); return np.where(q[:,2]<0,d,9)
    def studs(p):
        q=mx(q_(p)); d=np.full(len(p),9.,F)
        for i in range(3):
            for j in range(3): x=.118+i*.030; z=-.035+j*.034; b=V(x,.553-i*.0155-2.8*z*z,z); u=V(.35,1,0)/1.06; d=np.minimum(d,cap(q,b,b+u*.022,.0095,.0015))
            d=np.minimum(d,ell(q,(.098+.014*i,.355+.030*i,-.166+.006*i),(.0075,.0075,.0075)))
        return d
    def patch(p): q=q_(p); return np.maximum(smax(np.hypot(q[:,0],q[:,1]-.33)-.092,trunk(q,.034),.004),np.maximum(-trunk(q,.018),-q[:,2]))
    def pcol(v,n):
        q=q_(v); x,y=q[:,0],q[:,1]-.33; r=np.hypot(x,y); c=np.repeat(hexc('#f2ead6')[None],len(v),0); c=mix(c,hexc('#c9252d')[None],sst(.076,.083,r))
        for s in (1,-1): a=.62*s; u=x*np.cos(a)-y*np.sin(a); w=x*np.sin(a)+y*np.cos(a); wd=np.interp(w,[-.055,-.05,.012,.030,.060],[.012,.0165,.0165,.0065,.0065]); c=mix(c,hexc('#1f7a3d')[None],sst(.002,-.002,np.maximum(np.abs(u)-wd,np.abs(w)-.058)))
        return c,FIX
    def belt(p): return smax(np.abs(trunk(q_(p),.013))-.006,np.abs(q_(p)[:,1]-.018)-.020,.006)
    def buckle(p): q=q_(p); return np.maximum(rbox(q,(0,.018,-.135),(.034,.027,.008),.005),-rbox(q,(0,.018,-.135),(.022,.015,.03),.003))
    l2=lambda v,n:(lea(v,n)[0]*1.2,TOP)
    return [L(body,LOB,HIB,.0062,(4200,900),lea,.36,0,w_top),shirt(C_('#e9e4d8')),L(lambda p:onfront(q_(p),LAP,.018,.040),*fbox((0,.4,-.1),(.24,.2,.16)),.0040,(700,120),l2,.33,0,w_top),
        L(collar,*fbox((0,.55,0),(.2,.14,.2)),.0042,(900,150),l2,.34,0,w_rigid(1)),L(band,*fbox((0,HEM+.02,0),(.28,.1,.24)),.0055,(700,150),l2,.36,0,w_top),L(lambda p:cuffs(p,.058),LOB,HIB,.0052,(500,100),l2,.36,0,w_top),
        L(zips,*fbox((0,.2,-.1),(.24,.2,.14)),.0034,(500,0),C_('#cfd3d8',0),.3,1,w_top),L(studs,*fbox((0,.47,0),(.24,.17,.22)),.0036,(1400,0),C_('#cfd3d8',0),.22,1,w_top),L(patch,*fbox((0,.33,.1),(.13,.13,.12)),.0024,(4200,300),pcol,.75,0,w_top),
        L(belt,*fbox((0,.02,0),(.25,.1,.25)),.0052,(500,0),C_('#1a1412'),.5,0,w_rigid(0)),L(buckle,*fbox((0,.018,-.13),(.07,.06,.05)),.0028,(260,0),C_('#e8b33c',0),.25,1,w_rigid(0))]
@part('parka')
def _():
    f=lambda p:top(p,.040+.006*np.abs(np.sin(q_(p)[:,1]*42)),-.085,ru=.082,re=.072,rw=.062)
    def hood(p): q=q_(p); d=smax(ell(q,(0,.555,.055),(.150,.085,.120)),-ell(q,(0,.60,-.005),(.105,.10,.115)),.02); return d+.004*noise(q,12)
    def flaps(p): q=mx(q_(p)); s=trunk(q,.046); return np.where(q[:,2]<0,smax(rbox(np.stack([q[:,0],q[:,1],0*s],-1),(.105,.075,0),(.050,.026,.03),.008),np.abs(s-.004)-.007,.004),9)
    def pk(p): q=mx(q_(p)); s=trunk(q,.042); return np.where(q[:,2]<0,smax(rbox(np.stack([q[:,0],q[:,1],0*s],-1),(.105,.010,0),(.046,.060,.03),.010),np.abs(s-.004)-.009,.006),9)
    def zp(p): q=q_(p); return np.where(q[:,2]<0,np.maximum(np.abs(q[:,0])-.0065,np.maximum(np.abs(trunk(q,.045))-.007,np.abs(q[:,1]-.21)-.29)),9)
    return [L(f,LOB,HIB,.0066,(3800,850),T_(TOP,.10),.82,0,w_top),L(hood,*fbox((0,.56,.05),(.2,.15,.2)),.0055,(1000,200),T_(TOP,.10,12,.9),.85,0,w_rigid(1)),L(flaps,*fbox((0,.08,-.1),(.22,.08,.13)),.0045,(400,60),T_(TOP,.05,12,.82),.85,0,w_top),L(pk,*fbox((0,.0,-.1),(.22,.12,.13)),.005,(500,0),T_(TOP,.05,12,.95),.85,0,w_top),
        L(zp,*fbox((0,.21,-.13),(.05,.33,.12)),.0034,(300,40),C_('#b9bcc0',0),.35,.8,w_top),L(lambda p:cuffs(p,.066),LOB,HIB,.0055,(400,0),T_(TOP,.05,12,.8),.85,0,w_top)]
def blazer(hem,o,lap,shirtc,extra,ru=.074,re=.063,rw=.054,open_=(.004,.004,.055,.085)):
    ow=lambda y:np.interp(y,[-.1,.22,.42,.56],open_)
    def body(p): q=q_(p); d=top(p,o,hem,ru=ru,re=re,rw=rw); d=np.maximum(d,-trunk(q,-.010)); return smax(d,-np.maximum(np.abs(q[:,0])-ow(q[:,1]),q[:,2]+.02),.006)
    return [L(body,LOB,HIB,.0062,(3800,850),T_(TOP,.16,40),.92,0,w_top),shirt(C_(shirtc)),L(lambda p:onfront(q_(p),lap,o-.006,o+.013),*fbox((0,.4,-.1),(.24,.22,.16)),.0040,(600,120),T_(TOP,.14,40,1.25),.92,0,w_top)]+extra
def flatcollar(o=.0,h=.040,r=.092):
    def f(p): q=q_(p); yy=q[:,1]-.12*np.clip(-q[:,2]/.2,-.4,.6); R=np.hypot(q[:,0],(q[:,2]-.012)*1.08); return smax(smax(np.abs(R-(r+.30*np.clip(.60-yy,0,.12)))-.009,np.abs(yy-.555)-h,.010),-(q[:,2]+.075),.010)
    return f
LAP2=[(.006,.215),(.110,.400),(.088,.418),(.112,.440),(.088,.545),(.060,.535),(.045,.40)]
@part('tweed')
def _():
    tie=lambda p:(lambda q:np.where(q[:,2]<0,smax(poly(q[:,0],q[:,1],[(-.011,.520),(.011,.520),(.024,.26),(0,.225),(-.024,.26)]),np.abs(trunk(q,.010))-.007,.004),9))(q_(p))
    pkt=lambda p:(lambda q,s:np.where(q[:,2]<0,smax(rbox(np.stack([q[:,0],q[:,1],0*s],-1),(.105,.055,0),(.044,.016,.03),.005),np.abs(s-.002)-.006,.004),9))(mx(q_(p)),trunk(mx(q_(p)),.030))
    return blazer(-.075,.026,LAP2,'#e8e2d6',[L(flatcollar(),*fbox((0,.56,.03),(.19,.12,.19)),.0045,(600,120),T_(TOP,.14,40,1.2),.92,0,w_rigid(1)),buttons([.09,.175],.030,.004),L(tie,*fbox((0,.38,-.12),(.05,.19,.1)),.0036,(300,60),C_('#7a2f33'),.7,0,w_rigid(1)),L(pkt,*fbox((0,.055,-.1),(.2,.05,.12)),.004,(260,0),T_(TOP,.1,40,.85),.92,0,w_top)])
@part('coat')
def _():
    def sk(p): # long skirt, open a little at the front
        q=q_(p); t=np.clip(-(q[:,1]+.02)/.42,0,1); k=1/(1+.42*t); d=trunk(np.stack([q[:,0]*k,q[:,1]*0-.05,q[:,2]*k*(1-.10*t)],-1),.030)+.010*t*np.sin(np.arctan2(q[:,0],q[:,2])*9); d=np.maximum(d,-(d+.022)); return d,t,q
    def body(p):
        d=top(p,.032,-.04,ru=.078,re=.068,rw=.060); s,t,q=sk(p); s=smax(s,np.maximum(-.44-q[:,1],q[:,1]-.05),.012); s=smax(s,-np.maximum(np.abs(q[:,0])-.012-.07*t,q[:,2]),.006); return smin(d,s,.02)
    def scarf(p):
        q=q_(p); a=np.arctan2(q[:,0],-q[:,2]); y=q[:,1]-.560+.012*np.sin(a*2+1)-.02*np.cos(a); R=np.hypot(q[:,0]*.95,q[:,2]-.005); d=np.hypot((R-.100)/1.0,y/1.45)-.030; d=d+.006*np.sin((y*60+a*3)+2*noise(q,9)); tl=np.where(q[:,2]<0,smax(np.maximum(np.abs(q[:,0]-.055)-.038,np.abs(q[:,1]-.36)-.175),np.abs(trunk(q,.044)+.003*np.sin(q[:,0]*160))-.013,.010),9); return smin(d,tl,.02)
    def sc(v,n): b=(np.sin(q_(v)[:,1]*110)>.55).astype(F)*(q_(v)[:,1]<.30); return mix(hexc('#b33a2e')[None]*(1+.15*noise(v,40))[:,None],hexc('#e6d9bd')[None],b),FIX
    return [L(body,V(-.62,HIP-.50,-.30),HIB,.0070,(5200,1100),T_(TOP,.13,14),.95,0,w_coat),L(scarf,*fbox((0,.42,-.03),(.2,.27,.23)),.0050,(1700,250),sc,.95,0,w_rigid(1)),buttons([.02,.10,.18],.036,.03)]
@part('tee')
def _():
    f=lambda p:smax(top(p,.016,-.03,neck=.57,ru=.072,re=.078,rw=.07,end=-.175,amp=.6),neckcut(q_(p),.098,.595),.010)
    def arms(p): a=arm(p); m=smin(cap(a,(0,-.05,0),(0,-LEN_U,0),.050,.041),cap(a,(0,-LEN_U,0),(0,-LEN_U-LEN_L,0),.043,.029),.03); m=smin(m,ell(a,(0,-.13,-.012),(.050,.085,.050)),.02); return smin(m,ell(a,(.004,-LEN_U-.075,0),(.044,.085,.042)),.02)
    return [L(f,LOB,HIB,.0062,(3200,750),T_(TOP,.10),.9,0,w_top),L(arms,LOB,HIB,.0056,(1500,300),T_(SKIN,.04,20),.58,0,w_top)]
@part('hoodie')
def _():
    f=lambda p:top(p,.028,-.03,ru=.078,re=.066,rw=.056)
    def hood(p): q=q_(p); d=smax(ell(q,(0,.555,.060),(.140,.080,.125)),-ell(q,(0,.605,-.005),(.100,.10,.115)),.018); return d+.004*noise(q,12)
    def pk(p): q=q_(p); s=trunk(q,.034); return np.where(q[:,2]<0,smax(poly(np.abs(q[:,0]),q[:,1],[(-.01,.045),(.125,.045),(.125,.095),(.085,.175),(-.01,.175)]),np.abs(s)-.009,.006),9)
    def rib(p): q=q_(p); return smax(smax(trunk(q,.030)+.003*np.sin(np.arctan2(q[:,0],q[:,2])*50),-trunk(q,.0),.004),np.abs(q[:,1]+.03)-.030,.010)
    def strings(p): q=mx(q_(p)); return np.minimum(cap(q,(.034,.50,-.148),(.040,.36,-.166),.0050),cap(q,(.040,.36,-.166),(.040,.345,-.166),.0075))
    return [L(f,LOB,HIB,.0064,(3500,800),T_(TOP,.10),.92,0,w_top),L(hood,*fbox((0,.56,.05),(.19,.14,.2)),.0052,(1100,200),T_(TOP,.10,12,.92),.92,0,w_rigid(1)),L(pk,*fbox((0,.11,-.1),(.2,.12,.12)),.0046,(450,80),T_(TOP,.06,12,.88),.92,0,w_top),L(rib,*fbox((0,-.03,0),(.25,.08,.2)),.0055,(700,120),T_(TOP,.05,12,.82),.92,0,w_rigid(0)),L(strings,*fbox((0,.42,-.15),(.08,.12,.07)),.0032,(300,0),C_('#efece4'),.8,0,w_rigid(1)),L(lambda p:cuffs(p,.053),LOB,HIB,.0052,(400,0),T_(TOP,.05,12,.8),.92,0,w_top)]

# ------------------------------------------------------------------ bottoms
def legs(p,r=(.096,.070,.066),y1=.115,amp=1.,k2=None):
    q=q_(p); m=mx(p); d=smax(trunk(q,.004),np.abs(q[:,1]-.0)-.085,.03); hip,kn,an=(LX-.005,HIP-.02,0),(LX+.004,KNEE,-.008),(LX+.008,y1-.02,.012)
    th=cap(m,hip,kn,r[0],r[1]); sh=cap(m,kn,an,r[1]-.001,r[2]); y=p[:,1]
    g=lambda c,w,n,a,ph:amp*a*np.exp(-((y-c)/w)**2)*np.sin((y*n+noise(p+ph,9.)*1.5)*6.283)
    l=smin(th,sh,.02)+g(KNEE,.06,17,.0055,0)+g(.80,.06,13,.004,1)+g(y1+.05,.06,17,.0065,2); return smax(smin(d,l,.045),y1-y,.008)
LOL,HIL=V(-.26,.05,-.2),V(.26,1.06,.2)
def denim(v,n):
    m=mx(v); f=np.exp(-(ln(m-V(LX,.70,-.08))/.13)**2)+.5*np.exp(-(ln(m-V(LX,.70,.09))/.12)**2); s=(np.abs(np.abs(m[:,0]-LX-.072)-.004)<.0025)&(np.abs(n[:,0])>.8); return np.repeat((.95+.16*noise(v,14)+.55*f)[:,None],3,1)*(1+.0*s[:,None]),BOT
def rips(v,n):
    t,_=denim(v,n); m=mx(v); e=(m-V(LX,KNEE+.012,-.07))/V(.046,.036,.085); r=ln(e)+.16*noise(v,38); hit=n[:,2]<.3; sk=(r<.98)&hit; th=(r<1.32)&hit&~sk; s=np.full(len(v),BOT); s[sk]=SKIN; t=t.copy(); st=(np.abs((v[:,1]*62)%1-.5)<.13); t[sk]=.95; s2=sk&st; s[s2]=FIX; t[s2]=hexc('#dfe5ee'); s[th]=FIX; t[th]=hexc('#c9d3e2'); return t,s
@part('jeans')
def _(): return [L(legs,LOL,HIL,.0060,(3000,650),denim,.86,0,w_leg)]
@part('ripped')
def _(): return [L(legs,LOL,HIL,.0055,(4600,700),rips,.86,0,w_leg)]
@part('trousers')
def _(): return [L(lambda p:legs(p,(.099,.078,.076),.095,.7)-.004*np.exp(-((mx(p)[:,0]-LX)/.008)**2)*(p[:,2]<0)*(p[:,1]<.80),LOL,HIL,.0060,(2800,650),T_(BOT,.10),.9,0,w_leg)]
@part('shorts')
def _():
    m=lambda p:legs(p,(.102,.094,.09),.445,.8)
    pk=lambda p:(lambda q:rbox(q,(LX+.088,.63,0),(.024,.062,.058),.014))(mx(p))
    def calf(p): q=mx(p); d=smin(cap(q,(LX,.60,0),(LX+.004,KNEE,-.008),.060,.050),cap(q,(LX+.004,KNEE,-.01),(LX+.008,.07,.014),.047,.033),.02); return smin(d,ell(q,(LX+.008,.35,.022),(.047,.105,.050)),.025)
    return [L(m,LOL,HIL,.0060,(2200,500),T_(BOT,.10),.92,0,w_leg),L(pk,LOL,HIL,.0052,(500,0),T_(BOT,.06,12,.9),.92,0,w_leg),L(calf,LOL,HIL,.0052,(1300,250),T_(SKIN,.04,20),.6,0,w_leg)]
@part('tracksuit')
def _():
    f=lambda p:legs(p,(.099,.079,.064),.115,1.1)
    stripe=lambda p:np.where(np.abs(p[:,0])>LX,smax(np.maximum(np.abs(p[:,2])-.013,.13-p[:,1]),np.abs(f(p))-.0045,.003),9)
    return [L(f,LOL,HIL,.0058,(3000,650),T_(BOT,.10),.6,0,w_leg),L(stripe,LOL,HIL,.0042,(1500,200),C_('#f0eee8',0),.6,0,w_leg)]

# ------------------------------------------------------------------ shoes
AN=V(LX+.008,.100,.012); BASE=-.10
def foot(p): q=mx(p)-AN; c,s=np.cos(.12),np.sin(.12); return np.stack([q[:,0]*c+q[:,2]*s,q[:,1],-q[:,0]*s+q[:,2]*c],-1)
def sole(p,o,h,tread=0): 
    q=foot(p); w=np.interp(-q[:,2],[-.09,-.05,.02,.09,.16,.215],[.034,.045,.043,.057,.055,.030])+o; d=np.maximum(np.abs(q[:,0])-w,np.maximum(q[:,2]-.085-o,-q[:,2]-.205-o)); d=smax(d,np.abs(q[:,1]-BASE-h)-h,.010)
    return np.maximum(d,-np.where((np.abs((q[:,2]*28)%1-.5)<.17)&(q[:,1]<BASE+.012),(BASE+.004-q[:,1]),9)) if 0 else d
def upper(p,top_=.115,rt=.052):
    q=foot(p); f=smin(ell(q,(0,-.055,-.125),(.062,.055,.085)),ell(q,(0,-.045,-.02),(.052,.062,.10)),.05); f=smin(f,cap(q,(0,-.03,0),(0,top_,-.004),.050,rt),.045); return smax(smax(f,BASE+.018-q[:,1],.01),q[:,1]-top_,.008)
def laces(p,n=3,y0=-.012):
    q=foot(p); d=np.full(len(p),9.,F)
    for i in range(n): y=y0+i*.022; z=-.094+i*.009; d=np.minimum(d,np.minimum(cap(q,(-.03,y,z+.012),(.03,y+.012,z),.0048),cap(q,(.03,y,z+.012),(-.03,y+.012,z),.0048)))
    return d
LOF,HIF=V(-.25,-.02,-.26),V(.25,.30,.15)
RL=w_leg
@part('boots')
def _(): return [L(lambda p:upper(p,.125,.058)+.003*np.sin(foot(p)[:,1]*150)*np.exp(-((foot(p)[:,1]-.02)/.03)**2),LOF,HIF,.0052,(2000,400),T_(SHOE,.25,30,1.1),.38,0,RL),L(lambda p:sole(p,.008,.015),LOF,HIF,.0052,(600,140),C_('#0e0e10'),.8,0,RL),L(laces,LOF,HIF,.0036,(700,0),C_('#d9342b'),.7,0,RL)]
@part('sneakers')
def _():
    st=lambda p:(lambda q:np.maximum(np.abs(upper(p,.035,.050))-.004,np.minimum(np.abs(q[:,2]+.055+q[:,1]*.5)-.007,np.abs(q[:,2]+.028+q[:,1]*.5)-.007)*1.0) if 1 else 0)(foot(p))
    return [L(lambda p:upper(p,.035,.050),LOF,HIF,.0052,(1700,380),C_('#efece4'),.7,0,RL),L(lambda p:sole(p,.007,.017),LOF,HIF,.0052,(600,140),T_(SHOE,.05,20,1.),.8,0,RL),L(lambda p:laces(p,2,-.018),LOF,HIF,.0036,(500,0),C_('#d8d4ca'),.8,0,RL),L(lambda p:np.maximum(st(p),-foot(p)[:,1]-.075),LOF,HIF,.0040,(500,0),T_(SHOE,.05,20,1.),.7,0,RL),
        L(lambda p:smax(cap(foot(p),(0,-.02,0),(0,.09,-.002),.040,.040),foot(p)[:,1]-.075,.006),LOF,HIF,.0060,(300,60),C_('#e4e0d6'),.95,0,RL)]
@part('slippers')
def _():
    f=lambda p:(lambda q,u:smax(u,np.where(q[:,2]>-.05,q[:,1]+.055,q[:,1]-.02),.012))(foot(p),upper(p,.03,.05)-.004)
    return [L(f,LOF,HIF,.0052,(1100,250),T_(SHOE,.15,30,1.05),.95,0,RL),L(lambda p:sole(p,.006,.011),LOF,HIF,.0052,(450,120),C_('#3a3029'),.9,0,RL),L(lambda p:upper(p,.09,.044)+.004,LOF,HIF,.0056,(900,160),C_('#8d8f94'),.95,0,RL)]
@part('sandals')
def _():
    st=lambda p:(lambda q,u:np.maximum(np.maximum(u-.008,-u),np.minimum(np.abs(q[:,2]+.135)-.017,np.minimum(np.abs(q[:,2]+.070)-.014,np.maximum(np.abs(q[:,1]+.010)-.011,-q[:,2]-.04)))))(foot(p),upper(p,.10,.046))
    return [L(lambda p:upper(p,.125,.046),LOF,HIF,.0052,(1500,300),C_('#f4f2ec'),.95,0,RL),L(lambda p:sole(p,.008,.014),LOF,HIF,.0052,(500,120),C_('#5a3b22'),.85,0,RL),L(st,LOF,HIF,.0042,(900,150),C_('#7a5232'),.6,0,RL)]

# ------------------------------------------------------------------ head
EY,EX,EZ=.012,.049,-.104
def H(p): return p-HC
def skull(q): return smin(ell(q,(0,.052,.012),(.120,.130,.138)),ell(q,(0,-.045,-.028),(.094,.098,.100)),.05)
def sm_(q): return q[:,0]*-.16+(q[:,0]**2)*5.5
def head(p):
    q=H(p); m=mx(q); d=skull(q); d=smin(d,rbox(q,(0,-.108,-.062),(.050,.030,.042),.028),.05); d=smin(d,ell(m,(.064,-.030,-.075),(.038,.032,.036)),.035); d=smin(d,cap(m,(.018,.047,-.124),(.078,.046,-.096),.017,.013),.026)
    d=smax(d,-ell(m,(EX,EY,EZ-.030),(.031,.021,.028)),.018); d=smin(d,cap(q,(0,.026,-.122),(0,-.022,-.160),.0135,.020),.016); d=smin(d,ell(q,(0,-.027,-.163),(.024,.020,.021)),.014); d=smin(d,ell(m,(.021,-.030,-.146),(.014,.012,.015)),.010); d=smax(d,-ell(m,(.010,-.044,-.158),(.006,.006,.009)),.005)
    e=ell(m,(.122,-.004,.022),(.017,.038,.027)); e=smax(e,-ell(m,(.134,.0,.016),(.011,.024,.016)),.008); d=smin(d,e,.010)
    s=sm_(q); u=np.stack([q[:,0],q[:,1]-s,q[:,2]],-1); z=-.130; d=smin(d,cap(u,(-.026,-.0685,z),(.026,-.0685,z),.0060),.010); d=smin(d,cap(u,(-.018,-.086,z+.001),(.018,-.086,z+.001),.0082),.010); d=smax(d,-cap(u,(-.040,-.077,z-.012),(.040,-.077,z-.012),.0040),.004); d=smin(d,ell(q,(0,-.122,-.108),(.030,.022,.020)),.02)
    d=smin(d,cap(q,(0,-.07,.022),(0,-.215,.024),.060,.064),.03); return smin(d,smax(trunk(q_(p),-.006),np.abs(q_(p)[:,1]-.47)-.05,.05),.05)
RED=V(1.02,.62,.55)
def headcol(v,n):
    q=H(v); ax=np.abs(q[:,0]); m=mx(q); c=np.ones((len(v),3),F)*(1+.03*noise(v,24))[:,None]
    c=mix(c,RED[None],.50*np.exp(-(ln(m-V(.066,-.032,-.095))/.034)**2)); c=mix(c,RED[None],.55*np.exp(-(ln(q-V(0,-.026,-.178))/.022)**2)); c=mix(c,RED[None],.5*sst(.112,.13,ax)*(np.abs(q[:,1])<.05))
    yy=q[:,1]-sm_(q); lip=sst(.0140,.0085,np.abs(yy+.078))*sst(.034,.024,ax)*(q[:,2]<-.122); c=mix(c,V(.74,.40,.38)[None],lip*.8); c=mix(c,V(.22,.08,.08)[None],sst(.0050,.0020,np.abs(yy+.077))*sst(.043,.034,ax)*(q[:,2]<-.10)); return c,SKIN
def scalp(q): return sst(.050,.090,q[:,1]+.35*q[:,2]+.045)*sst(.02,-.0,-q[:,2]-.082)*sst(-.02,.01,q[:,1])
def headmask(v,n):
    q=H(v); sh=scalp(q)*(.80+.2*noise(v,160)); yy=q[:,1]-sm_(q); lip=sst(.016,.010,np.abs(yy+.078))*sst(.04,.03,np.abs(q[:,0]))
    st=np.maximum(sst(-.050,-.080,q[:,1])*sst(.03,-.03,q[:,2])*sst(-.20,-.165,q[:,1]),sst(.012,.004,np.abs(q[:,1]+.058-.0*q[:,0]))*sst(.045,.03,np.abs(q[:,0]))*(q[:,2]<-.11))*(1-lip); return np.stack([sh,st*(.8+.2*noise(v,150))],-1)
def lid(p):
    m=mx(H(p)); c=V(EX,EY,EZ+.010); e=ln(m-c); sh=np.maximum(e-.0318,-(e-.0268)); up=(m[:,1]-EY)+.10*(m[:,0]-EX); return smin(smax(sh,.0095-up,.002),smax(sh,up+.0150,.002),.0005)
def brow(p): q=mx(H(p)); return smin(cap(q,(.022,.052,-.146),(.056,.066,-.137),.0088,.0080),cap(q,(.056,.066,-.137),(.088,.049,-.104),.0080,.0035),.004)
def eyes():
    V_,N_,T__,C=[],[],[],[]; rad=[0,.10,.215,.235,.30,.42,.46,.8,1.25,1.7]; cols=['#0a0a0c','#0a0a0c','#0a0a0c','#59b4d8','#4a9cc4','#2a6f9a','#f7f3ea','#f7f3ea','#f3ece0','#e8dccd']; n=18
    for s in (1,-1):
        c=HC+V(EX*s,EY,EZ+.010); base=len(V_)
        for r,cc in zip(rad,cols):
            for k in range(n): a=k/n*2*np.pi; d=V(np.sin(r)*np.cos(a),np.sin(r)*np.sin(a),-np.cos(r)); V_.append(c+d*.0275); N_.append(d); C.append(hexc(cc))
        for i in range(len(rad)-1):
            for k in range(n): a,b=base+i*n+k,base+i*n+(k+1)%n; T__+=[(a,b,b+n),(a,b+n,a+n)] if 0 else [(a,b+n,b),(a,a+n,b+n)]
        g=V(.20,.30,-1); g/=ln(g); r1=np.cross(g,V(0,1,0)); r1/=ln(r1); r2=np.cross(r1,g); b2=len(V_); V_.append(c+g*.0283); N_.append(g); C.append(V(1,1,1))
        for k in range(8): a=k/8*2*np.pi; d=g+(r1*np.cos(a)+r2*np.sin(a))*.11; d/=ln(d); V_.append(c+d*.0279); N_.append(d); C.append(V(1,1,1))
        for k in range(8): T__.append((b2,b2+1+(k+1)%8,b2+1+k)); 
    v,nn,t=np.array(V_,F),np.array(N_,F),np.array(T__,np.uint32); a,b,d=v[t[:,0]],v[t[:,1]],v[t[:,2]]; fl=(np.cross(b-a,d-a)*nn[t[:,0]]).sum(-1)<0; t[fl]=t[fl][:,::-1]; return dict(raw=[(v,nn,t)]*2,colarr=np.array(C,F),rough=.12,metal=0,w=w_rigid(2))
@part('head')
def _(): return [L(head,HC-V(.21,.36,.23),HC+V(.21,.23,.23),.0040,(6500,900),headcol,.58,0,w_head,headmask),L(lid,HC-V(.11,.05,.16),HC+V(.11,.07,-.04),.0022,(1000,100),lambda v,n:(np.repeat(V(.92,.80,.76)[None],len(v),0),SKIN),.55,0,w_rigid(2)),L(lambda p:brow(p)+.0018*noise(p,90),HC-V(.12,0,.18),HC+V(.12,.10,-.06),.0032,(500,60),T_(BROW,.2,60,1.),.8,0,w_rigid(2)),eyes()]
@part('hands')
def _():
    def f(p):
        a=arm(p); q=a-V(0,-LEN_U-LEN_L,0); q=np.stack([-q[:,2],q[:,1],q[:,0]],-1); b=-1
        d=rbox(q,(0,-.050,0),(.041,.044,.019),.017); d=smin(d,cap(q,(0,.02,0),(0,-.03,0),.030,.033),.02)
        for i in range(4):
            x=.031-i*.0205; l0=(.036,.041,.038,.030)[i]; p0=V(x,-.092+abs(i-1.2)*.004,0); g=0.
            for j,(l,an) in enumerate(zip((l0,l0*.78,l0*.62),(.75,.95,.7))): g+=an; p1=p0+V(0,-np.cos(g),b*np.sin(g))*l; d=smin(d,cap(q,p0,p1,.0118-.0008*j,.0110-.0009*j),.0055); p0=p1
        return smin(d,smin(cap(q,(.030,-.030,b*.008),(.055,-.062,b*.022),.0165,.0135),cap(q,(.055,-.062,b*.022),(.050,-.096,b*.038),.0132,.0105),.006),.012)
    lo,hi=V(-.64,HIP-.20,-.10),V(.64,HIP+.13,.10); return [L(f,lo,hi,.0042,(2200,320),T_(SKIN,.05,30),.6,0,w_top)]
# ------------------------------------------------------------------ hair and beard
HATY=.075
def hatline(q): return q[:,1]+.10*q[:,2]-HATY       # above this line a hat covers the hair
def hairline(q): # negative inside the hair-covered area of the scalp
    ax=np.abs(q[:,0]); front=-(q[:,2]+.075)-(.0)+0*ax; return -np.minimum(q[:,1]-np.interp(q[:,2],[-.12,-.07,-.01,.03,.08,.16],[.098,.075,.028,.005,-.055,-.085]),1.)
def shorthair(p):
    q=H(p); a=np.arctan2(q[:,0],-q[:,2]+.02); s=skull(q); lock=.007*np.sin(a*16+q[:,1]*40+2.5*noise(q,14)); d=s-.018-.016*sst(.06,.16,q[:,1])-lock; d=np.maximum(d,-(s+.004)); d=smax(d,hairline(q)+.4*lock,.010); m=mx(q); d=smax(d,-ell(m,(.126,-.006,.018),(.026,.046,.034)),.006)
    for i in range(6): x=-.075+i*.030; d=smin(d,cap(q,(x,.150,-.075),(x+.014,.128-abs(i-2.5)*.006,-.136),.022,.007),.014)
    return d
def longhair(p):
    q=H(p); s=skull(q); a=np.arctan2(q[:,0],q[:,2]); lock=.008*np.sin(a*15+3*noise(q,9)+q[:,1]*6); d=smax(s-.026-lock,hairline(q)+.35*lock,.012); d=np.maximum(d,-(s+.004))
    t=np.clip(-(q[:,1]-.05)/.30,0,1); c=np.hypot(q[:,0]/(.138+.012*t),(q[:,2]-.022)/(.140-.010*t)); cur=(c-1)*.135-lock*1.3; cur=np.maximum(cur,-(cur+.034)); lim=np.maximum(q[:,1]-.08,-.225-q[:,1]+.02*np.sin(a*11)); cur=smax(cur,lim,.02); cur=smax(cur,-(q[:,2]-(-.050+.05*t)),.018)
    return smin(d,cur,.015)
def hcol(v,n): q=H(v); return np.repeat((.92+.22*noise(v*V(3,.6,3),22)+.25*sst(.10,.20,q[:,1]))[:,None],3,1),HAIR
LOH,HIH=HC-V(.20,.27,.22),HC+V(.20,.24,.24)
def undhat(f): return lambda p:smax(f(p),hatline(H(p)),.004)
@part('short')
def _(): return [L(shorthair,LOH,HIH,.0048,(2600,420),hcol,.6,0,w_rigid(2))]
@part('short_hat')
def _(): return [L(undhat(shorthair),LOH,HIH,.0048,(1100,220),hcol,.6,0,w_rigid(2))]
@part('long')
def _(): return [L(longhair,LOH,HIH,.0050,(3600,520),hcol,.55,0,w_rigid(2))]
@part('long_hat')
def _(): return [L(undhat(longhair),LOH,HIH,.0050,(2600,380),hcol,.55,0,w_rigid(2))]
@part('mohawk')
def _():
    def f(p):
        q=H(p); d=np.full(len(p),9.,F)
        for i in range(12):
            t=i/11; an=np.radians(-47+t*150); c0=V(0,.050+.128*np.cos(an),.012+.140*np.sin(an)); u=V(0,np.cos(an),np.sin(an)); l=.105+.075*np.sin(np.pi*min(1,t*1.15+.12)); bend=V(0,.12,.55)
            for s in (-1,0,1): a=c0-u*.02+V(s*.012,0,0); m=a+u*l*.55+V(s*.010,0,0); e=a+(u+bend*.55)*l+V(s*.018*(1 if i%2 else .4),0,.01*(i%3)); d=smin(d,smin(cap(q,a,m,.0215,.0165),cap(q,m,e,.0165,.0030),.006),.0065)
        return d+.0016*np.sin(q[:,0]*420+q[:,2]*60+noise(q,20)*4)
    def c(v,n): r=ln(H(v)-V(0,.03,.012)); t=(.42+.65*sst(.13,.24,r)); return np.repeat(t[:,None],3,1)+(.55*sst(.24,.34,r))[:,None]*V(1.,.9,.6),HAIR
    return [L(f,HC-V(.08,.10,.24),HC+V(.08,.42,.36),.0046,(3600,500),c,.55,0,w_rigid(2))]
def beardshape(q): return np.maximum(np.maximum(q[:,1]+.035-1.1*np.clip(q[:,2]+.02,0,.06)*0-.55*np.clip(np.abs(q[:,0])-.055,0,.06),q[:,2]-.018),-9)
@part('beard')
def _():
    def f(p):
        q=H(p); h=head(p); lock=.006*np.sin(q[:,0]*150+3*noise(q,14)); d=h-.008-.010*sst(.01,-.05,q[:,2])-.016*sst(-.07,-.15,q[:,1])*sst(.0,-.07,q[:,2])-lock*sst(.02,-.04,q[:,2]); d=np.maximum(d,-(h+.004)); d=smax(d,beardshape(q)+.4*lock,.010); d=smax(d,-.185-q[:,1],.02); d=smax(d,np.where(q[:,1]<-.11,q[:,2]+.030+.25*np.clip(-.11-q[:,1],0,1),-9),.012); d=np.maximum(d,np.where(q[:,1]<-.10,np.abs(q[:,0])-.095,-9)); m=mx(np.stack([q[:,0],q[:,1]-sm_(q)*.8,q[:,2]],-1)); return smax(smax(d,-ell(m,(0,-.077,-.15),(.036,.018,.06)),.006),-ell(q,(0,-.02,-.17),(.034,.034,.06)),.006)
    return [L(f,HC-V(.15,.25,.21),HC+V(.15,.05,.06),.0044,(2200,350),hcol,.75,0,w_rigid(2))]
@part('moustache')
def _():
    def f(p): q=H(p); m=mx(np.stack([q[:,0],q[:,1]-sm_(q)*.4,q[:,2]],-1)); return smin(cap(m,(.004,-.055,-.150),(.032,-.062,-.141),.0115,.0095),cap(m,(.032,-.062,-.141),(.058,-.052,-.118),.0095,.0030),.006)+.0016*np.sin(q[:,0]*500)
    return [L(f,HC-V(.09,.10,.19),HC+V(.09,-.02,-.08),.0030,(600,80),hcol,.7,0,w_rigid(2))]
# ------------------------------------------------------------------ hats
@part('beanie')
def _():
    def f(p): q=H(p); d=ell(q,(0,.055,.014),(.140,.158,.156))+.0035*np.sin(np.arctan2(q[:,0],q[:,2])*36); d=smin(d,ell(q,(.01,.205,.050),(.050,.035,.05)),.04); return smax(np.maximum(d,-ell(q,(0,.05,.014),(.119,.130,.135))),-(hatline(q)+.0),.006)
    def r(p): q=H(p); d=ell(q,(0,.055,.014),(.149,.170,.165))+.004*np.sin(np.arctan2(q[:,0],q[:,2])*44); return smax(np.maximum(d,-ell(q,(0,.05,.014),(.126,.140,.144))),np.abs(hatline(q)-.016)-.024,.012)
    return [L(f,HC-V(.18,.06,.2),HC+V(.18,.28,.22),.0048,(1700,300),T_(HAT,.10,12),.95,0,w_rigid(2)),L(r,HC-V(.18,.06,.2),HC+V(.18,.20,.22),.0048,(1300,220),T_(HAT,.08,12,.85),.95,0,w_rigid(2))]
@part('flatcap')
def _():
    def f(p): q=H(p); d=ell(q,(0,.128,.000),(.155,.062,.178)); d=smin(d,ell(q,(0,.105,.03),(.138,.055,.142)),.03); return smax(np.maximum(d,-ell(q,(0,.05,.012),(.122,.136,.140))),-(hatline(q)+.004),.008)
    def b(p): q=H(p); y=q[:,1]-.098+1.6*q[:,0]**2+.25*np.clip(-q[:,2]-.12,0,.1); d=np.hypot(q[:,0]/.115,(q[:,2]+.115)/.090)-1; return smax(d*.09,np.abs(y)-.007,.006)
    c=lambda k:(lambda v,n:(np.repeat((k*(1+.18*noise(v,60)+.10*np.sin(v[:,0]*190)*np.sin(v[:,2]*190)))[:,None],3,1),HAT))
    return [L(f,HC-V(.2,.0,.22),HC+V(.2,.24,.22),.0050,(1700,300),c(1.),.95,0,w_rigid(2)),L(b,HC-V(.15,.0,.24),HC+V(.15,.16,-.02),.0040,(500,100),c(.85),.95,0,w_rigid(2))]
@part('bucket')
def _():
    def f(p): q=H(p); R=np.hypot(q[:,0]/.93,q[:,2]-.012); y=q[:,1]; r=np.interp(y,[.07,.19,.21],[.150,.122,.112]); d=smax((R-r)*.95,y-.205,.018); d=np.maximum(d,-np.maximum(R-r+.016,y-.187)); br=np.maximum(np.abs(y-.075+.42*(R-.145)+.006*np.sin(np.arctan2(q[:,0],q[:,2])*4))-.0095,np.maximum(R-.222,.138-R)); return smax(smin(d,br,.012),.02-y,.004)
    b=lambda p:(lambda q,R:np.maximum(np.abs(R-(.150-.23*(q[:,1]-.07)))-.0065,np.abs(q[:,1]-.105)-.014))(H(p),np.hypot(H(p)[:,0]/.93,H(p)[:,2]-.012))
    return [L(f,HC-V(.25,.02,.25),HC+V(.25,.24,.27),.0052,(2400,420),T_(HAT,.10,12),.92,0,w_rigid(2)),L(b,HC-V(.2,-.06,.2),HC+V(.2,.15,.22),.0046,(500,0),T_(HAT,.05,12,.6),.9,0,w_rigid(2))]
@part('cap')
def _():
    def f(p): q=H(p); a=np.arctan2(q[:,0],q[:,2]); d=ell(q,(0,.055,.010),(.136,.148,.152))+.0025*np.exp(-((np.abs((a/np.pi*3)%1-.5)-.5)/.03)**2); d=smin(d,ell(q,(0,.203,.010),(.012,.009,.012)),.004); return smax(np.maximum(d,-ell(q,(0,.05,.012),(.122,.136,.140))),-(hatline(q)+.002),.005)
    def b(p): q=H(p); y=q[:,1]-.083+3.0*q[:,0]**2+.12*(-q[:,2]-.12); d=(np.hypot(q[:,0]/.100,np.where(q[:,2]<-.12,(q[:,2]+.12)/.125,(q[:,2]+.12)/.07))-1)*.09; return smax(d,np.abs(y)-.006,.006)
    return [L(f,HC-V(.18,.0,.2),HC+V(.18,.25,.22),.0050,(1600,300),T_(HAT,.07,12),.85,0,w_rigid(2)),L(b,HC-V(.14,.0,.28),HC+V(.14,.14,-.05),.0040,(600,120),T_(HAT,.05,12,.8),.85,0,w_rigid(2))]
# ------------------------------------------------------------------ accessories
@part('sunglasses')
def _():
    ln_=lambda p:(lambda m:smax(ell(np.stack([m[:,0]-.050,(m[:,1]-.012),0*m[:,0]],-1),(0,0,0),(.036,.029,1)),np.abs(m[:,2]+.146-1.6*m[:,0]**2-.004)-.0045,.004))(mx(H(p)))
    fr=lambda p:(lambda m:np.minimum(cap(m,(0,.018,-.150),(.016,.018,-.148),.0055),np.minimum(cap(m,(.080,.020,-.132),(.128,.016,-.030),.0052),cap(m,(.128,.016,-.030),(.130,.006,.035),.0052))))(mx(H(p)))
    return [L(ln_,HC-V(.10,.03,.18),HC+V(.10,.05,-.10),.0028,(700,80),C_('#0c0c10',0),.08,.2,w_rigid(2)),L(fr,HC-V(.15,.02,.18),HC+V(.15,.04,.05),.0034,(600,60),C_('#19191c',0),.3,0,w_rigid(2))]
@part('earring')
def _(): return [L(lambda p:torus(H(p),(.126,-.050,.020),.0135,.0036,0),HC+V(.10,-.08,-.01),HC+V(.15,-.02,.05),.0020,(400,0),C_('#e8b33c',0),.2,1,w_rigid(2))]
@part('chain')
def _():
    def f(p,o=.0):
        q=q_(p); d=np.full(len(p),9.,F)
        for i in range(25): t=(i/24-.5)*2; x=.092*np.sin(t*1.65); y=.515-.105*max(0,np.cos(t*1.57))**.8; z=-(_pd(y)+.034-.02*abs(t))+_pz(y); d=np.minimum(d,ell(q,(x,y,z),(.0088,.0088,.0070)))
        return np.minimum(d,torus(q,(0,.383,-(_pd(.383)+.040)),.017,.0048,2))
    return [L(f,*fbox((0,.45,-.12),(.12,.12,.10)),.0030,(1600,0),C_('#e8b33c',0),.22,1,w_rigid(1))]
@part('backpack')
def _():
    b=lambda p:rbox(q_(p),(0,.30,.222),(.150,.200,.078),.055)+.004*noise(p,9)
    k=lambda p:rbox(q_(p),(0,.215,.305),(.110,.085,.030),.026)+.003*noise(p,12)
    s=lambda p:(lambda q:smax(np.maximum(np.abs(trunk(q,.040))-.007,np.abs(q[:,0]-.118)-.019),np.maximum(q[:,2]-.12,.16-q[:,1]),.006))(mx(q_(p)))
    z=lambda p:(lambda q:np.minimum(cap(q,(-.10,.262,.334),(.10,.262,.334),.0048),cap(q,(-.03,.505,.21),(.03,.505,.21),.010)))(q_(p))
    return [L(b,*fbox((0,.3,.22),(.19,.25,.13)),.0060,(1300,260),C_('#2f5a8a'),.8,0,w_rigid(1)),L(k,*fbox((0,.21,.30),(.15,.13,.07)),.0055,(600,100),C_('#24486e'),.8,0,w_rigid(1)),L(s,*fbox((0,.34,0),(.20,.25,.21)),.0055,(800,120),C_('#1c2f48'),.8,0,w_rigid(1)),L(z,*fbox((0,.38,.27),(.13,.15,.10)),.0036,(300,0),C_('#d8d2c4'),.5,0,w_rigid(1))]
# ------------------------------------------------------------------ loose props, in their own frames (the game places them)
def loose(name,layers): PARTS[name]=lambda:layers
def bagparts(w,h,l):
    def f(p): wob=.010*noise(p,9)+.005*noise(p+3,19); t=np.clip((p[:,1]+h)/(h*2),0,1); k=.84+.16*t; o=np.stack([p[:,0]/k,p[:,1],p[:,2]/k],-1); a=rbox(o,(0,0,0),(w,h,l),.035)+wob; return np.maximum(a,-(rbox(o,(0,.05,0),(w-.013,h+.03,l-.013),.03)+wob))
    def s(p):
        m=mx(p); d=np.full(len(p),9.,F); pts=[(w+.003,-h*.6,-l*.45),(w+.006,h*.9,-l*.45),(.010,h+.155,-.026),(.010,h+.155,.026),(w+.006,h*.9,l*.45),(w+.003,-h*.6,l*.45)]
        for a,b in zip(pts[:-1],pts[1:]): d=np.minimum(d,cap(m,a,b,.0085))
        return d
    lo,hi=-V(w+.05,h+.05,l+.05),V(w+.05,h+.19,l+.05); Ls=[L(f,lo,hi,.0085,(1300,260),lambda v,n:(mix(hexc('#2a62b8')[None],hexc('#18438a')[None],.4+.6*noise(v,12)),FIX),.42,0,w_rigid(0)),L(s,lo,hi,.0052,(700,140),C_('#f7c516',0),.55,0,w_rigid(0))]
    rg=np.random.default_rng(5); cols=['#1f8a45','#7a4a1c','#bfe3ea','#1f8a45','#c9252d','#d8dde2','#7a4a1c']; B=[]
    for i,c in enumerate(cols): u=V(rg.normal(0,.25),1,rg.normal(0,.25)); u/=ln(u); B.append((V((-.36,.32,-.26,.34,0,-.34,.30)[i]*w,h*.62+.03*rg.random(),(-.62,-.5,-.15,.02,.30,.52,.6)[i]*l),u,c))
    def bot(p):
        d=np.full(len(p),9.,F)
        for c,u,_ in B: y=(p-c)@u; r=ln(p-c-y[:,None]*u); d=np.minimum(d,np.maximum((r-np.interp(y,[-.10,.03,.075,.125,.128,.142],[.030,.030,.0135,.012,.0145,.0145]))*.8,np.maximum(-.10-y,y-.142)))
        return d
    def bc(v,n): D=np.stack([ln(v-c-((v-c)@u)[:,None]*u) for c,u,_ in B],-1); i=D.argmin(-1); k=np.stack([hexc(c) for *_,c in B])[i]; y=np.array([((v[j]-B[i[j]][0])@B[i[j]][1]) for j in range(len(v))]); k=mix(k,hexc('#f2f2ee')[None],(y>.122).astype(F)); return k,FIX
    Ls.append(L(bot,lo,hi+V(0,.05,0),.0056,(1500,250),bc,.18,0,w_rigid(0))); return Ls
loose('bluebag',bagparts(.125,.165,.175)); loose('bluebig',bagparts(.150,.215,.190))
loose('paperbag',[L(lambda p:np.maximum(rbox(p,(0,-.15,0),(.11,.15,.055),.012)+.005*noise(p,10),-rbox(p,(0,-.12,0),(.10,.17,.047),.01)),V(-.15,-.34,-.1),V(.15,.05,.1),.0062,(500,120),C_('#e8e2d0'),.9,0,w_rigid(0)),L(lambda p:np.hypot(np.hypot(p[:,0],p[:,1]+.0)-.045,np.abs(p[:,2])-.035)-.0045+np.where(p[:,1]<-.02,9,0),V(-.08,-.04,-.07),V(.08,.08,.07),.0036,(300,40),C_('#b89a6a'),.9,0,w_rigid(0))])
loose('broom',[L(lambda p:cap(p,(0,-.32,0),(0,1.0,0),.0135),V(-.04,-.36,-.04),V(.04,1.04,.04),.0065,(220,60),C_('#a57c46'),.7,0,w_rigid(0)),L(lambda p:(lambda t:smax(rbox(np.stack([p[:,0]/(1+.7*t),p[:,1],p[:,2]/(1+.5*t)],-1),(0,-.42,0),(.085,.10,.030),.02)+.004*np.sin(p[:,0]*260),-.52-p[:,1],.004))(np.clip(-(p[:,1]+.32)/.2,0,1)),V(-.2,-.56,-.08),V(.2,-.28,.08),.0060,(700,120),C_('#c9a14e',.25,40),.95,0,w_rigid(0))])
def dogbody(p):
    m=mx(p); d=smin(ell(p,(0,.345,-.12),(.090,.100,.130)),ell(p,(0,.355,.10),(.078,.085,.135)),.06); d=smin(d,cap(p,(0,.40,-.20),(0,.50,-.27),.055,.050),.04); d=smin(d,ell(p,(0,.525,-.300),(.072,.066,.080)),.03); d=smin(d,cap(p,(0,.500,-.360),(0,.490,-.420),.036,.028),.025); return smin(d,cap(m,(.055,.565,-.275),(.088,.495,-.262),.024,.018)+0*m[:,0],.008)+.003*noise(p,26)
def dogcol(v,n):
    c=hexc('#9a6430')[None]*(1+.12*noise(v,20))[:,None]; c=mix(c,hexc('#ead9bd')[None],np.maximum(sst(.32,.27,v[:,1]),sst(-.35,-.39,v[:,2])*sst(.52,.49,v[:,1])));c=mix(c,hexc('#5a3517')[None],sst(.062,.080,np.abs(v[:,0]))*(v[:,2]<-.22)*(v[:,1]>.44)); c=mix(c,hexc('#141010')[None],((ln(v-V(0,.503,-.450))<.020)|(ln(mx(v)-V(.034,.543,-.366))<.0125)).astype(F)); return c,FIX
loose('dog',[L(dogbody,V(-.14,.2,-.48),V(.14,.64,.28),.0052,(3200,500),dogcol,.85,0,w_rigid(0)),L(lambda p:ell(p,(0,.507,-.448),(.017,.013,.012)),V(-.04,.47,-.48),V(.04,.54,-.42),.0030,(120,0),C_('#141010',0),.2,0,w_rigid(0)),L(lambda p:smax(np.abs(ln(np.stack([p[:,0],0*p[:,0],p[:,2]+.232+.7*(p[:,1]-.44)],-1))-.058)-.007,np.abs(p[:,1]-.44+.6*(p[:,2]+.23))-.012,.004),V(-.09,.36,-.33),V(.09,.52,-.14),.0042,(300,40),C_('#c9252d',0),.6,0,w_rigid(0))])
loose('dogleg',[L(lambda p:smin(cap(p,(0,.02,0),(0,-.235,0),.036,.022),ell(p,(0,-.252,-.016),(.028,.018,.038)),.015),V(-.06,-.29,-.08),V(.06,.08,.06),.0046,(300,60),lambda v,n:(mix(hexc('#8a5829')[None],hexc('#ead9bd')[None],sst(-.16,-.20,v[:,1])),FIX),.85,0,w_rigid(0))])
loose('dogtail',[L(lambda p:smin(cap(p,(0,0,0),(0,.09,.05),.022,.018),cap(p,(0,.09,.05),(0,.17,.035),.018,.007),.01),V(-.05,-.04,-.04),V(.05,.20,.09),.0042,(260,50),C_('#8a5829'),.85,0,w_rigid(0))])

# ------------------------------------------------------------------ bake
def bake(name):
    res=[]
    for l in PARTS[name]():
        ms=l['raw'] if 'raw' in l else mesh(l['f'],l['lo'],l['hi'],l['vox'],tris=[max(1,t) for t in l['tris']] if l['tris'][1] else [l['tris'][0]])
        lay=[]
        for lod in range(2):
            if lod>=len(ms): lay.append(None); continue
            v,n,t=ms[lod]
            c,s=(l['colarr'],FIX) if 'colarr' in l else l['col'](v,n); c=np.broadcast_to(np.asarray(c,F),(len(v),3)); s=np.broadcast_to(np.asarray(s,np.uint8),(len(v),))
            w=l['w'](v); ix=np.argsort(-w,1)[:,:4]; ww=np.take_along_axis(w,ix,1); ww=ww/ww.sum(1,keepdims=True); wi=np.round(ww*255).astype(int); wi[:,0]+=255-wi.sum(1); m=l['mask'](v,n) if l.get('mask') else np.zeros((len(v),2),F)
            rec=np.zeros(len(v),np.dtype([('p','<i2',3),('n','i1',3),('slot','u1'),('c','u1',3),('rough','u1'),('metal','u1'),('mask','u1',2),('bi','u1',4),('bw','u1',4),('_','u1',3)]))
            rec['p']=np.round(v*8000); rec['n']=np.round(n*127); rec['slot']=s; rec['c']=np.round(np.sqrt(np.clip(c/2,0,1))*255); rec['rough']=round(l['rough']*255); rec['metal']=round(l['metal']*255); rec['mask']=np.round(np.clip(m,0,1)*255); rec['bi']=ix; rec['bw']=wi; lay.append((rec,np.asarray(t,np.uint16).reshape(-1)))
        res.append(lay)
    out={}
    for lod in range(2):
        V_,I=[],[]; b=0
        for lay in res:
            if lay[lod] is None: continue
            r,t=lay[lod]; V_.append(r); I.append(t.astype(np.uint32)+b); b+=len(r)
        if not V_: out[lod]=(b'',b'',0,0); continue
        assert b<65536; out[lod]=(np.concatenate(V_).tobytes(),np.concatenate(I).astype('<u2').tobytes(),b,sum(map(len,I)))
    return name,out
def read(path):
    if not os.path.exists(path): return {}
    d=open(path,'rb').read(); n=struct.unpack('<I',d[4:8])[0]; h=json.loads(d[8:8+n]); o=8+n; r={}
    for k,v in h['parts'].items(): r[k]={i:(d[o+x['v']:o+x['v']+x['nv']*28],d[o+x['i']:o+x['i']+x['ni']*2],x['nv'],x['ni']) for i,x in enumerate(v)}
    return r
if __name__=='__main__':
    names=sys.argv[1:] or list(PARTS); all_=read(OUT) if sys.argv[1:] else {}
    with ProcessPoolExecutor(4) as ex:
        for k,o in ex.map(bake,names): all_[k]=o; print(k,[x[3]//3 for x in o.values()],flush=True)
    blob=b''; H_={}
    for k in sorted(all_):
        H_[k]=[]
        for lod in range(2): v,i,nv,ni=all_[k][lod]; i=i+b'\0'*(-len(i)%4); H_[k].append(dict(v=len(blob),nv=nv,i=len(blob)+len(v),ni=ni)); blob+=v+i
    j=json.dumps(dict(stride=28,scale=8000,abd=ABD,bones=BONES,parts=H_),separators=(',',':')).encode(); j+=b' '*(-len(j)%4)
    os.makedirs(os.path.dirname(OUT),exist_ok=True); d=b'BUAL'+struct.pack('<I',len(j))+j+blob; open(OUT,'wb').write(d); print(len(d)//1024,'KB, gzipped',len(gzip.compress(d))//1024,'KB')
