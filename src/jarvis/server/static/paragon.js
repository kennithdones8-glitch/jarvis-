"use strict";
// Paragon Clash: an original arena fighting game, served by JARVIS at /games/paragon and shown on the Games page
// in a frame of its own (so its keys never reach the chat). Game logic only; paragon3d.js adds the 3D renderer.
{
// ---------------------------------------------------------------- basics
const W=1280,H=720,GROUND=600,STAGE_W=2000,FPS=60;
const cv=document.getElementById('c'),ctx=cv.getContext('2d');
const $=id=>document.getElementById(id);
const rad=d=>d*Math.PI/180,lerp=(a,b,t)=>a+(b-a)*t,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const ease=t=>t*t*(3-2*t),rnd=(a,b)=>a+Math.random()*(b-a),pick=a=>a[(Math.random()*a.length)|0];
const FD='Rajdhani,Bahnschrift,"DIN Condensed","Avenir Next Condensed","Arial Narrow",sans-serif',fnt=(w,s)=>`${w} ${s}px ${FD}`;
let DPR=1;
const wrapEl=document.getElementById('wrap');
// canvas backing size, plus the menu board scale: a 960-wide design board on desktop, 800 on phones, 640 on tiny screens
function fit(){DPR=Math.min(2,window.devicePixelRatio||1);const r=cv.getBoundingClientRect();cv.width=Math.round(r.width*DPR);cv.height=Math.round(r.height*DPR);
  const ds=r.width>=900?960:r.width>=520?800:640;wrapEl.style.setProperty('--us',(r.width/ds).toFixed(4));wrapEl.classList.toggle('cmp',ds<960);wrapEl.classList.toggle('tiny',ds<800)}
const ro=new ResizeObserver(fit);ro.observe(cv);

// ---------------------------------------------------------------- sound (synthesised; starts on first click)
const SND={ac:null,on:true};
function ac(){if(!SND.ac){try{SND.ac=new (window.AudioContext||window.webkitAudioContext)()}catch(e){SND.on=false}}return SND.ac}
function noise(dur,freq,q,vol,type='lowpass'){const a=ac();if(!a||!SND.on)return;const n=a.createBuffer(1,Math.ceil(a.sampleRate*dur),a.sampleRate),d=n.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=(Math.random()*2-1)*(1-i/d.length)**2;const s=a.createBufferSource();s.buffer=n;const f=a.createBiquadFilter();f.type=type;f.frequency.value=freq;f.Q.value=q;const g=a.createGain();g.gain.value=vol;s.connect(f).connect(g).connect(a.destination);s.start()}
function tone(f0,f1,dur,vol,type='sine'){const a=ac();if(!a||!SND.on)return;const o=a.createOscillator(),g=a.createGain();o.type=type;o.frequency.setValueAtTime(f0,a.currentTime);o.frequency.exponentialRampToValueAtTime(Math.max(20,f1),a.currentTime+dur);g.gain.setValueAtTime(vol,a.currentTime);g.gain.exponentialRampToValueAtTime(.001,a.currentTime+dur);o.connect(g).connect(a.destination);o.start();o.stop(a.currentTime+dur)}
const sfx={
  hit:(big)=>{noise(big?.22:.12,big?900:1800,1,big?.7:.45);tone(big?140:220,40,big?.25:.12,big?.6:.35)},
  block:()=>{noise(.08,4000,4,.3,'bandpass');tone(900,600,.06,.15,'square')},
  whoosh:()=>noise(.14,1200,.8,.18,'bandpass'),
  beam:()=>{tone(220,880,.4,.18,'sawtooth');noise(.4,3000,1,.15)},
  boom:()=>{noise(.6,400,.7,.9);tone(90,30,.6,.8)},
  super:()=>{tone(110,880,.7,.22,'sawtooth');tone(220,1760,.7,.12,'square')},
  ko:()=>{tone(300,40,1.2,.6,'sawtooth');noise(1,500,.5,.6)},
  ui:()=>tone(660,990,.07,.12,'triangle')};

// ---------------------------------------------------------------- poses (degrees; limbs 0 = straight down, 90 = forward, 180 = up)
const PK=['th1','sh1','th2','sh2','tl','hd','ua1','fa1','ua2','fa2','rot','lift'];
const IDLE={th1:22,sh1:-6,th2:-12,sh2:-24,tl:9,hd:0,ua1:38,fa1:146,ua2:18,fa2:152,rot:0,lift:0};
const P=o=>Object.assign({},IDLE,o);
const POSE={
  idle:P({}),breath:P({ua1:42,fa1:140,tl:11,th1:25,sh1:-9}),
  walkA:P({th1:34,sh1:6,th2:-28,sh2:-40,tl:12}),walkB:P({th1:-6,sh1:-34,th2:20,sh2:2,tl:12,ua1:30,fa1:150}),
  crouch:P({th1:82,sh1:-14,th2:42,sh2:-70,tl:22,ua1:55,fa1:130,ua2:40,fa2:135}),
  block:P({tl:-4,ua1:62,fa1:172,ua2:52,fa2:176,th1:18,sh1:-4,th2:-16,sh2:-26,hd:-6}),
  cblock:P({th1:82,sh1:-14,th2:42,sh2:-70,tl:6,ua1:70,fa1:172,ua2:60,fa2:176}),
  jump:P({th1:78,sh1:-48,th2:46,sh2:-82,tl:12,ua1:70,fa1:120,ua2:-30,fa2:20}),
  hit:P({tl:-26,hd:-24,ua1:-26,fa1:14,ua2:-40,fa2:-4,th1:12,sh1:2,th2:-18,sh2:-22}),
  hit2:P({tl:30,hd:18,ua1:10,fa1:30,ua2:-10,fa2:20,th1:20,sh1:0,th2:-20,sh2:-30}),
  fall:P({rot:-70,tl:-10,hd:-20,ua1:150,fa1:170,ua2:120,fa2:160,th1:40,sh1:20,th2:20,sh2:-10}),
  down:P({rot:-90,tl:0,hd:-10,ua1:160,fa1:175,ua2:140,fa2:170,th1:10,sh1:0,th2:-6,sh2:-10}),
  rise:P({th1:82,sh1:-14,th2:42,sh2:-70,tl:30,ua1:20,fa1:40,ua2:10,fa2:30}),
  jabW:P({tl:14,ua1:62,fa1:110}),jab:P({tl:20,th1:32,sh1:-4,th2:-22,sh2:-30,ua1:90,fa1:90,ua2:16,fa2:150}),
  crossW:P({tl:4,ua2:20,fa2:120}),cross:P({tl:28,th1:36,sh1:0,th2:-26,sh2:-34,ua2:92,fa2:90,ua1:30,fa1:150}),
  hookW:P({tl:-8,ua1:20,fa1:60,ua2:40,fa2:130}),hook:P({tl:30,ua1:96,fa1:120,th1:40,sh1:2,th2:-30,sh2:-38,hd:8}),
  kickW:P({th1:95,sh1:-30,tl:-6,ua1:50,fa1:140,ua2:-20,fa2:30}),kick:P({th1:96,sh1:92,th2:-8,sh2:-12,tl:-22,ua1:40,fa1:140,ua2:-30,fa2:10}),
  upW:P({th1:60,sh1:-10,th2:20,sh2:-60,tl:24,ua1:10,fa1:40}),up:P({th1:16,sh1:-4,th2:-26,sh2:-40,tl:-14,ua1:172,fa1:176,ua2:10,fa2:110,hd:-14}),
  sweepW:P({th1:82,sh1:-14,th2:42,sh2:-70,tl:30}),sweep:P({th1:88,sh1:96,th2:46,sh2:-74,tl:40,ua1:-30,fa1:0,ua2:-60,fa2:-20}),
  low:P({th1:82,sh1:-14,th2:42,sh2:-70,tl:30,ua1:96,fa1:94,ua2:40,fa2:135}),
  castW:P({tl:-6,ua1:24,fa1:64,ua2:16,fa2:54}),cast:P({tl:16,th1:38,sh1:0,th2:-32,sh2:-34,ua1:92,fa1:92,ua2:84,fa2:88}),
  throwW:P({tl:-18,ua1:150,fa1:200,ua2:140,fa2:190}),throw:P({tl:26,ua1:100,fa1:96,ua2:90,fa2:90,th1:40,sh1:0,th2:-34,sh2:-40}),
  airP:P({th1:70,sh1:-50,th2:40,sh2:-80,tl:22,ua1:120,fa1:112,ua2:-20,fa2:20}),
  airK:P({th1:118,sh1:112,th2:30,sh2:-60,tl:-14,ua1:60,fa1:140,ua2:-40,fa2:0}),
  fly:P({rot:78,tl:0,hd:-60,th1:6,sh1:4,th2:-6,sh2:-8,ua1:176,fa1:180,ua2:20,fa2:20}),
  power:P({tl:-12,hd:-10,ua1:128,fa1:150,ua2:-128,fa2:-150,th1:34,sh1:-2,th2:-34,sh2:-30}),
  win:P({tl:-6,hd:-8,ua1:176,fa1:182,ua2:20,fa2:150,th1:16,sh1:-4,th2:-14,sh2:-20}),
  intro:P({tl:4,ua1:24,fa1:96,ua2:14,fa2:60})};
function mix(a,b,t){const o={};for(const k of PK)o[k]=lerp(a[k],b[k],t);return o}

// ---------------------------------------------------------------- roster (all original characters)
const ROSTER=[
 {id:'warden',name:'NIGHTWARDEN',tag:'Gadget vigilante',scale:1.03,speed:4.3,jump:17.5,sup:'BLACKOUT',spName:'Grapple line',
  c:{suit:'#2b3244',dark:'#141923',trim:'#46536b',glow:'#3ff0e0',skin:'#c99a7a',cape:'#0f131c'},
  bio:'A night-shift detective in smart armour. Grapple line pulls enemies in; the Blackout super cuts the lights and strikes from the dark.'},
 {id:'volt',name:'VOLTCASE',tag:'Armoured inventor',scale:1.05,speed:4.0,jump:16.5,sup:'OVERCLOCK',spName:'Ion lance',
  c:{suit:'#1e5fc4',dark:'#0e2c60',trim:'#e9eef7',glow:'#7fe0ff',skin:'#d8b08c'},
  bio:'Engineer in a self-built cobalt suit. The ion lance hits across half the arena; Overclock fires a mega-beam and a missile swarm.'},
 {id:'flux',name:'FLUX',tag:'Shape-shifting kid',scale:.9,speed:5.2,jump:18.5,sup:'FULL SHIFT',spName:'Stone fist',
  c:{suit:'#232634',dark:'#12131b',trim:'#6d3fe0',glow:'#9dff4a',skin:'#b98563'},
  bio:'A teenager whose crystal heart rewrites his body mid-fight. Stone fist launches foes; Full Shift turns him into a crystal titan.'},
 {id:'aerion',name:'AERION',tag:'Sky-born powerhouse',scale:1.0,speed:4.5,jump:19,sup:'SKY BREAKER',spName:'Comet tackle',
  c:{suit:'#d8333b',dark:'#6f141d',trim:'#f3efe6',glow:'#ffd86a',skin:'#e2b48f',hair:'#f2c14e'},
  bio:'Newest hero of a family of flyers. Comet tackle works on the ground and in the air; Sky Breaker carries a foe into orbit and back.'},
 {id:'kitsune',name:'KITSUNE-9',tag:'Blade ninja',scale:.96,speed:5.0,jump:19.5,sup:'NINE TAILS',spName:'Shuriken fan',
  c:{suit:'#1d1d22',dark:'#0b0b0e',trim:'#ff7a1a',glow:'#ffb347',skin:'#d4a07c',mask:'#f4efe8'},
  bio:'Masked swordswoman with a fox spirit bound to her blades. Shuriken fan zones from range; Nine Tails splits her into nine.'},
 {id:'graven',name:'GRAVEN',tag:'Gravity tyrant',scale:1.12,speed:3.4,jump:15.5,sup:'EVENT HORIZON',spName:'Gravity well',
  c:{suit:'#3b2160',dark:'#1b0f2e',trim:'#8f7cb0',glow:'#c77dff',skin:'#9c8fb0'},
  bio:'A warlord who bends weight itself. Gravity well drags enemies into a crushing orb; Event Horizon opens a pocket black hole.'},
 {id:'flailo',name:'FLAILO',tag:'Inflatable showman',scale:1.06,speed:4.4,jump:20,sup:'GRAND OPENING',spName:'Leaf-blower gust',
  c:{suit:'#ff6a1a',dark:'#b23a06',trim:'#ffd400',glow:'#ffb21f',skin:'#ff6a1a'},
  bio:'A wacky inflatable tube man who escaped a car-lot sale and taught himself kung fu. His gust blows foes across the arena; Grand Opening whips up a confetti tornado.'}];

// ---------------------------------------------------------------- moves (frames at 60 fps; hit boxes relative to feet: x forward, y up)
// s startup, a active, r recovery; box [x, y-top, w, h]; kb knockback [x, y]
const MOVES={
 L1:{s:5,a:3,r:9,w:'jabW',k:'jab',box:[18,178,78,34],dmg:34,stun:15,kb:[3,0],next:['L2','H','HF','HB','SP'],fx:'punch'},
 L2:{s:5,a:3,r:11,w:'crossW',k:'cross',box:[18,180,84,34],dmg:38,stun:16,kb:[3.5,0],next:['L3','TL','H','HF','HB','SP'],fx:'punch'},
 TL:{s:8,a:3,r:15,w:'crossW',k:'overhand',box:[20,196,96,42],dmg:58,stun:20,kb:[8,-2],next:['SP','SU'],fx:'punch',dash:4},
 HB:{s:11,a:4,r:20,w:'kickW',k:'spin',box:[30,176,132,50],dmg:90,stun:26,kb:[16,-6],knock:1,next:['SP','SU'],fx:'kick',dash:2},
 L3:{s:7,a:4,r:16,w:'hookW',k:'hook',box:[20,190,92,46],dmg:52,stun:22,kb:[11,-3],next:['SP','SU'],fx:'punch',dash:3},
 H:{s:10,a:4,r:18,w:'kickW',k:'kick',box:[30,160,118,46],dmg:82,stun:24,kb:[13,-4],next:['SP','SU'],fx:'kick',dash:2},
 HF:{s:9,a:5,r:20,w:'upW',k:'up',box:[10,230,86,120],dmg:74,stun:30,kb:[3,-17],launch:1,next:['SP','SU'],fx:'kick'},
 SW:{s:9,a:5,r:20,w:'sweepW',k:'sweep',box:[30,46,132,40],dmg:66,stun:30,kb:[5,-6],knock:1,low:1,next:['SP'],fx:'kick'},
 LL:{s:5,a:3,r:10,w:'crouch',k:'low',box:[20,96,88,30],dmg:28,stun:14,kb:[3,0],low:1,next:['SW','SP'],fx:'punch',crouch:1},
 JL:{s:4,a:6,r:6,w:'jump',k:'airP',box:[24,170,84,50],dmg:44,stun:18,kb:[4,0],air:1,over:1,fx:'punch'},
 JH:{s:6,a:7,r:8,w:'jump',k:'airK',box:[16,110,110,70],dmg:68,stun:22,kb:[6,-2],air:1,over:1,fx:'kick'},
 TH:{s:16,a:2,r:20,w:'throwW',k:'throw',dmg:0,throwProp:1},
 GR:{s:5,a:3,r:22,w:'jabW',k:'cast',box:[10,200,70,180],dmg:88,stun:30,kb:[10,-11],knock:1,grab:1,unblock:1,fx:'punch'}};
// per-hero versions of the universal buttons: each fighter's own kick, launcher, combo finisher and grab
const MV_ROUND=Object.assign({},MOVES.H,{k:'round',s:11,box:[30,200,128,52],dmg:86}),
 MV_KNEE=Object.assign({},MOVES.HF,{k:'knee',box:[14,196,84,112],dash:5}),
 MV_REARUP=Object.assign({},MOVES.L3,{k:'rearUp',box:[16,236,80,110],kb:[7,-10],dash:2}),
 MV_TD={s:6,a:4,r:34,w:'crouch',k:'takedown',box:[10,130,96,130],dmg:96,stun:30,kb:[3,-1.5],knock:1,grab:1,td:1,unblock:1,fx:'punch',dash:7};
const HERO_MV={warden:{H:MV_ROUND,GD:MV_TD},volt:{L3:MV_REARUP},flux:{H:MV_ROUND,HF:MV_KNEE},aerion:{L3:MV_REARUP},
 kitsune:{H:MV_ROUND,HF:MV_KNEE,GD:MV_TD},graven:{GD:MV_TD},flailo:{}};
const K2D={overhand:'cross',rearUp:'up',round:'kick',spin:'kick',knee:'up',takedown:'low'}; // 2D stand-in poses (fallback renderer, hit timing)
const mv=(f,k)=>(HERO_MV[f.id]&&HERO_MV[f.id][k])||MOVES[k];
// second specials: down + special
const SPECIALS2={
 warden:{s:8,a:16,r:14,w:'kickW',k:'airK',box:[10,160,115,100],dmg:84,stun:24,kb:[10,-7],knock:1,over:1,leap:[11,-12],air:1,fx:'kick',name:'Cape glide'},
 volt:{s:9,a:5,r:20,w:'castW',k:'power',box:[-70,240,250,240],dmg:72,stun:26,kb:[15,-8],knock:1,fx:'beam',burst:1,name:'Repulsor burst'},
 flux:{s:5,a:16,r:12,w:'walkA',k:'cross',box:[0,210,105,210],dmg:76,stun:28,kb:[5,-3],dashv:17,through:1,fx:'kick',name:'Speed shift'},
 aerion:{s:10,a:2,r:18,w:'castW',k:'cast',proj:'wave',dmg:58,name:'Sonic clap'},
 kitsune:{s:9,a:1,r:12,w:'crouch',k:'idle',teleport:1,name:'Shadow step'},
 graven:{s:14,a:6,r:22,w:'upW',k:'power',box:[-130,95,380,95],dmg:82,stun:28,kb:[6,-14],launch:1,low:1,shock:1,fx:'kick',name:'Mass slam'},
 flailo:{s:6,a:26,r:16,w:'castW',k:'power',box:[-50,220,200,210],dmg:24,stun:18,kb:[2,-1],multi:6,spin:1,fx:'punch',name:'Noodle spin'}};
const SPECIALS={
 warden:{s:13,a:3,r:24,w:'castW',k:'cast',proj:'hook',dmg:44},
 volt:{s:14,a:9,r:22,w:'castW',k:'cast',box:[50,196,700,30],dmg:92,stun:26,kb:[10,-3],fx:'beam',beam:1},
 flux:{s:10,a:7,r:21,w:'upW',k:'up',box:[10,260,170,190],dmg:104,stun:34,kb:[4,-18],launch:1,fx:'rock',dash:7,rock:1},
 aerion:{s:7,a:18,r:13,w:'kickW',k:'fly',box:[0,190,120,110],dmg:106,stun:30,kb:[12,-9],knock:1,fx:'kick',fly:19,air:2},
 kitsune:{s:10,a:2,r:18,w:'castW',k:'cast',proj:'shuriken',dmg:30},
 graven:{s:16,a:2,r:24,w:'castW',k:'cast',proj:'well',dmg:16},
 flailo:{s:10,a:2,r:17,w:'castW',k:'cast',proj:'gust',dmg:52}};

// ---------------------------------------------------------------- state
const G={mode:'cpu',diff:1,stage:0,screen:'title',picks:[0,4],wins:[0,0],round:1,timer:99,tick:0,F:[],proj:[],fx:[],
  shake:0,slow:0,flash:0,announce:null,cam:{x:STAGE_W/2,y:0,z:1},sup:null,prop:null,paused:false,over:false,koT:0,pre:0};

function mkFighter(i,ch){
  const def=ROSTER[ch];
  return {i,def,id:def.id,x:i?STAGE_W/2+260:STAGE_W/2-260,y:GROUND,vx:0,vy:0,face:i?-1:1,hp:1000,lag:1000,meter:0,
    st:'idle',t:0,move:null,mf:0,hitDone:false,stun:0,hs:0,combo:0,grounded:true,inv:0,chain:false,
    pose:mix(POSE.idle,POSE.idle,0),trail:[],cape:null,beast:0,ai:{t:0,cd:0,block:0,want:null},inp:blankInp(),hitBy:null,flashT:0};}
function blankInp(){return {left:0,right:0,up:0,down:0,lightP:0,heavyP:0,specialP:0,superP:0,interactP:0,upP:0}}

// ---------------------------------------------------------------- input
const keys=new Set(),pressed=new Set();
const K1={left:'KeyA',right:'KeyD',up:'KeyW',down:'KeyS',light:'KeyJ',heavy:'KeyK',special:'KeyL',super:'KeyI',interact:'KeyU'};
const K2={left:'ArrowLeft',right:'ArrowRight',up:'ArrowUp',down:'ArrowDown',light:'Comma',heavy:'Period',special:'Slash',super:'Semicolon',interact:'Quote'};
const K2b={light:'Numpad1',heavy:'Numpad2',special:'Numpad3',super:'Numpad5',interact:'Numpad0'};
addEventListener('keydown',e=>{
  if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space','Slash','Quote'].includes(e.code)&&G.screen==='fight')e.preventDefault();
  if(!keys.has(e.code))pressed.add(e.code);keys.add(e.code);
  if((e.code==='Escape'||e.code==='KeyP')&&G.screen==='fight'){if(curOv==='keys')$('keysok').click();else togglePause()}
  if(G.screen!=='fight')menuKey(e);
});
addEventListener('keyup',e=>keys.delete(e.code));
addEventListener('blur',()=>keys.clear());
const touchState={};
document.querySelectorAll('#touch button').forEach(b=>{
  const k=b.dataset.k;
  const on=e=>{e.preventDefault();ac();if(!touchState[k])touchState['_p_'+k]=1;touchState[k]=1;b.classList.add('on')};
  const off=e=>{e.preventDefault();touchState[k]=0;b.classList.remove('on')};
  b.addEventListener('pointerdown',on);b.addEventListener('pointerup',off);b.addEventListener('pointercancel',off);b.addEventListener('pointerleave',off);
});
// [buffer] a press is remembered for BUF steps (~0.12 s) so an attack tapped just before the last one ends still comes out;
// startMove/startSuper clear it, so one press never fires two moves
const BUF=7,BUF_ACTS=['light','heavy','special','super','interact'];
function buffered(f,i){const b=f._buf||(f._buf={});for(const a of BUF_ACTS){if(i[a+'P'])b[a]=BUF;else if(b[a]>0)b[a]--;i[a+'P']=b[a]>0?1:0}return i}
function clearBuf(f){if(f._buf)for(const a of BUF_ACTS)f._buf[a]=0}
function readInput(map,alt,touch){
  const h=c=>keys.has(c),p=c=>pressed.has(c);
  const i=blankInp();
  i.left=h(map.left)||(touch&&touchState.left);i.right=h(map.right)||(touch&&touchState.right);
  i.up=h(map.up)||(touch&&(touchState.up||touchState.up2));i.down=h(map.down)||(touch&&touchState.down);
  const tp=k=>touch&&touchState['_p_'+k];
  i.upP=p(map.up)||tp('up')||tp('up2');
  for(const a of ['light','heavy','special','super','interact'])i[a+'P']=p(map[a])||(alt&&p(alt[a]))||tp(a);
  return i;
}

// ---------------------------------------------------------------- skeleton (heroic proportions: about eight heads tall)
const add=(a,b)=>[a[0]+b[0],a[1]+b[1]];
const DESIGN={
  warden:{suit:'#2a303d',plate:'#3d4759',dark:'#10141c',accent:'#3ff0e0',glove:'#151a23',boot:'#151a23',belt:'#8a7640',skin:'#c99a7a',head:'cowl',armor:1,emblem:'eye',build:{sh:1.12,chest:1.08,waist:.9,arm:1.04}},
  volt:{suit:'#1c58b8',plate:'#e8edf6',dark:'#0a214c',accent:'#7fe0ff',glove:'#e8edf6',boot:'#0d2a5c',belt:'#0a214c',head:'helm',armor:1,emblem:'core',build:{sh:1.16,chest:1.1,waist:.92}},
  flux:{suit:'#252a3a',plate:'#6d3fe0',dark:'#11131b',accent:'#9dff4a',glove:'#1b1e2a',boot:'#3a3f55',belt:'#6d3fe0',skin:'#b98563',hair:'#173022',head:'kid',emblem:'crystal',build:{sh:.95,chest:.92,waist:.92,arm:.95,torso:.95,head:1.1}},
  aerion:{suit:'#d22f38',plate:'#f1ece2',dark:'#62101a',accent:'#ffd86a',glove:'#f1ece2',boot:'#f1ece2',belt:'#ffd86a',skin:'#e2b48f',hair:'#f2c14e',head:'hero',emblem:'wing',build:{sh:1.2,chest:1.16,waist:.9,arm:1.1,leg:1.03}},
  kitsune:{suit:'#1c1c23',plate:'#30303b',dark:'#09090c',accent:'#ff7a1a',glove:'#30303b',boot:'#30303b',belt:'#ff7a1a',skin:'#d4a07c',head:'fox',emblem:'slash',build:{sh:.94,chest:.95,waist:.8,arm:.94,leg:1.04}},
  graven:{suit:'#3a1f5e',plate:'#5d3d8c',dark:'#160a26',accent:'#c77dff',glove:'#25133d',boot:'#25133d',belt:'#9a86bd',head:'crown',armor:1,emblem:'void',build:{sh:1.32,chest:1.28,waist:1.12,arm:1.22,leg:1.12,torso:1.05}},
  flailo:{suit:'#ff6a1a',plate:'#ffd400',dark:'#a8360a',accent:'#ffb21f',glove:'#ffd400',boot:'#a8360a',belt:'#ffd400',head:'tube',emblem:'sale',tube:1,build:{sh:.9,chest:.86,waist:.98,arm:.88,leg:.95}}};
function BUILD(f){const b=Object.assign({sh:1,chest:1,waist:1,arm:1,leg:1,torso:1,head:1},DESIGN[f.id].build);
  if(f.beast)for(const k of ['sh','chest','arm','leg'])b[k]*=1.18;return b}
function skel(f,pose,ov){
  const B=BUILD(f),s=f.def.scale*1.14*(f.beast?1.4:1),face=f.face,p=pose;
  const T=53*s*B.leg,S=52*s*B.leg,TO=76*s*B.torso,NK=7*s,HR=14.5*s*B.head,UA=39*s*B.arm,FA=37*s*B.arm;
  const d=(a,l)=>[Math.sin(rad(a))*l*face,Math.cos(rad(a))*l];
  const hf=[3*s*face,0],hb=[-6*s*face,0];
  const k1=add(hf,d(p.th1,T)),f1=add(k1,d(p.sh1,S)),k2=add(hb,d(p.th2,T)),f2=add(k2,d(p.sh2,S));
  let drop=Math.max(f1[1],f2[1]);if(!f.grounded&&!ov)drop=(T+S)*.92;
  const hip=[0,-drop-p.lift*s];
  const u=[Math.sin(rad(p.tl))*face,-Math.cos(rad(p.tl))],nf=[Math.cos(rad(p.tl))*face,Math.sin(rad(p.tl))];
  const at=(t,o)=>[hip[0]+u[0]*TO*t+nf[0]*o,hip[1]+u[1]*TO*t+nf[1]*o];
  const nk=at(1,0),sh=at(.86,6*s*B.sh),sh2=at(.86,-11*s*B.sh);
  const ha=rad(p.tl+p.hd),hd=[nk[0]+Math.sin(ha)*(NK+HR*.9)*face,nk[1]-Math.cos(ha)*(NK+HR*.9)];
  const e1=add(sh,d(p.ua1,UA)),h1=add(e1,d(p.fa1,FA)),e2=add(sh2,d(p.ua2,UA)),h2=add(e2,d(p.fa2,FA));
  const pts={hip,k1:add(hip,k1),f1:add(hip,f1),k2:add(hip,k2),f2:add(hip,f2),hf:add(hip,hf),hb:add(hip,hb),nk,sh,sh2,hd,e1,h1,e2,h2};
  let U=u,N=nf;
  if(p.rot){const r=rad(p.rot)*face,c=Math.cos(r),sn=Math.sin(r);for(const k in pts){const q=pts[k];const x=q[0]-hip[0],y=q[1]-hip[1];pts[k]=[hip[0]+x*c-y*sn,hip[1]+x*sn+y*c]}
    U=[u[0]*c-u[1]*sn,u[0]*sn+u[1]*c];N=[nf[0]*c-nf[1]*sn,nf[0]*sn+nf[1]*c]}
  if(p.rot&&f.grounded&&Math.abs(p.rot)>40){let low=-1e9;for(const k in pts)low=Math.max(low,pts[k][1]);for(const k in pts)pts[k][1]-=low+4*s}
  pts.u=U;pts.nf=N;pts.TO=TO;pts.s=s;pts.HR=HR;pts.B=B;return pts;
}

// ---------------------------------------------------------------- drawing helpers (comic-book cel shading)
function shade(hex,amt){if(hex.startsWith('rgb'))return hex;let c=hex.replace('#','');if(c.length===3)c=c.split('').map(x=>x+x).join('');const n=parseInt(c,16);let r=n>>16,g=n>>8&255,b=n&255;const t=amt<0?0:255,p=Math.abs(amt);r=Math.round((t-r)*p)+r;g=Math.round((t-g)*p)+g;b=Math.round((t-b)*p)+b;return `rgb(${r},${g},${b})`}
const RIM={on:false,col:'#ff4d8d'},INK='#06070b',LIGHT=[-.55,-.83];
function disc(c,p,r,fill){c.fillStyle=fill;c.beginPath();c.arc(p[0],p[1],r,0,Math.PI*2);c.fill()}
function glowDot(c,p,r,col,a=1){c.save();c.globalCompositeOperation='lighter';const g=c.createRadialGradient(p[0],p[1],0,p[0],p[1],r);g.addColorStop(0,col);g.addColorStop(1,'rgba(0,0,0,0)');c.globalAlpha=a;c.fillStyle=g;c.beginPath();c.arc(p[0],p[1],r,0,Math.PI*2);c.fill();c.restore()}
let FLAT=null; // a ghost colour: draw flat silhouettes only (after-images)
// a body segment shaped like a muscle: thick near `peak`, tapering to rounded ends; lit side, hard shadow side, ink line
function muscle(c,a,b,wA,wM,wB,col,dk,o={}){
  const dx=b[0]-a[0],dy=b[1]-a[1],L=Math.hypot(dx,dy)||1,nx=-dy/L,ny=dx/L,pk=o.peak??.38,bo=o.bias??0;
  const m=[a[0]+dx*pk,a[1]+dy*pk];
  const p1=[a[0]+nx*wA,a[1]+ny*wA],p2=[b[0]+nx*wB,b[1]+ny*wB],q1=[a[0]-nx*wA,a[1]-ny*wA];
  const c1=[m[0]+nx*wM*(1.22+bo),m[1]+ny*wM*(1.22+bo)],c2=[m[0]-nx*wM*(1.22-bo),m[1]-ny*wM*(1.22-bo)];
  const an=Math.atan2(ny,nx);
  const path=()=>{c.beginPath();c.moveTo(p1[0],p1[1]);c.quadraticCurveTo(c1[0],c1[1],p2[0],p2[1]);c.arc(b[0],b[1],wB,an,an+Math.PI,true);
    c.quadraticCurveTo(c2[0],c2[1],q1[0],q1[1]);c.arc(a[0],a[1],wA,an+Math.PI,an,true);c.closePath()};
  if(FLAT){c.fillStyle=FLAT;path();c.fill();return}
  const sd=(nx*LIGHT[0]+ny*LIGHT[1])<0?1:-1; // +n faces away from the light
  c.save();path();c.fillStyle=col;c.fill();c.clip();
  c.save();c.translate(nx*sd*wM*1.15,ny*sd*wM*1.15);path();c.fillStyle=dk;c.fill();c.restore();
  c.strokeStyle='rgba(255,255,255,.32)';c.lineWidth=Math.max(1.2,wM*.26);c.lineCap='round';c.beginPath();
  c.moveTo(a[0]-nx*sd*wA*.5+dx*.12,a[1]-ny*sd*wA*.5+dy*.12);c.lineTo(m[0]-nx*sd*wM*.75,m[1]-ny*sd*wM*.75);c.stroke();
  if(o.detail)o.detail(c,{a,b,m,nx,ny,sd,L});
  c.restore();
  path();c.strokeStyle=INK;c.lineWidth=2.3;c.lineJoin='round';c.stroke();
  if(RIM.on){c.save();c.globalCompositeOperation='lighter';c.strokeStyle=RIM.col;c.globalAlpha=.4;c.lineWidth=1.3;c.beginPath();
    if(sd>0){c.moveTo(p1[0],p1[1]);c.quadraticCurveTo(c1[0],c1[1],p2[0],p2[1])}else{c.moveTo(b[0]-nx*wB,b[1]-ny*wB);c.quadraticCurveTo(c2[0],c2[1],q1[0],q1[1])}c.stroke();c.restore()}
}
function smoothClosed(c,P){const n=P.length,mid=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2];let s=mid(P[n-1],P[0]);c.beginPath();c.moveTo(s[0],s[1]);
  for(let i=0;i<n;i++){const q=mid(P[i],P[(i+1)%n]);c.quadraticCurveTo(P[i][0],P[i][1],q[0],q[1])}c.closePath()}

// cloth (capes, Kitsune's scarf): a short chain that trails the shoulders
function cloth(f,anchor,n,len){
  if(!f.cape||f.cape.length!==n)f.cape=Array.from({length:n},(_,i)=>({x:anchor[0]-i*len*.3*f.face,y:anchor[1]+i*len*.95,px:anchor[0]-i*len*.3*f.face,py:anchor[1]+i*len*.95}));
  const pts=f.cape;if(Math.hypot(pts[0].x-anchor[0],pts[0].y-anchor[1])>len*4){f.cape=null;return cloth(f,anchor,n,len)}pts[0].x=anchor[0];pts[0].y=anchor[1];pts[0].px=anchor[0];pts[0].py=anchor[1];
  const wind=Math.sin(G.tick*.07+f.i)*.4-f.vx*.08-f.face*.35;
  for(let i=1;i<n;i++){const q=pts[i],vx=(q.x-q.px)*.9,vy=(q.y-q.py)*.9;q.px=q.x;q.py=q.y;q.x+=vx+wind;q.y+=vy+.9}
  for(let k=0;k<3;k++)for(let i=1;i<n;i++){const a=pts[i-1],b=pts[i],dx=b.x-a.x,dy=b.y-a.y,dd=Math.hypot(dx,dy)||1,df=(dd-len)/dd;b.x-=dx*df;b.y-=dy*df;if(f.grounded&&b.y>f.y-2)b.y=f.y-2}
  return pts;
}
function wobble(f,p){
  const t=G.tick+f.i*40;
  return Object.assign({},p,{fa1:p.fa1+Math.sin(t*.33)*28,fa2:p.fa2+Math.sin(t*.29+1.3)*34,ua1:p.ua1+Math.sin(t*.21)*10,
    ua2:p.ua2+Math.sin(t*.25+2)*18,tl:p.tl+Math.sin(t*.17)*7,hd:p.hd+Math.sin(t*.23+.5)*14});
}

// ---------------------------------------------------------------- fighter rendering
function palette(f){const D=DESIGN[f.id];if(!f.beast)return D;
  return Object.assign({},D,{suit:'#1f3a1a',plate:'#9dff4a',dark:'#0b1a09',glove:'#2c4d22',boot:'#2c4d22',belt:'#9dff4a',armor:1})}
function drawFighter(c,f,pose,opt={}){
  if(f.id==='flailo'&&!opt.ghost)pose=wobble(f,pose);
  const sk=skel(f,pose,opt.portrait),s=sk.s,B=sk.B,D=palette(f),face=f.face,id=f.id;
  const ox=opt.portrait?0:f.x,oy=opt.portrait?0:f.y;
  c.save();c.translate(ox,oy);
  if(f.st==='held'&&f.heldRot&&!opt.portrait){c.translate(0,-100);c.rotate(f.heldRot);c.translate(0,100)} // [throws]
  if(f.flashT>0&&!opt.ghost)c.scale(1.05,.96);
  if(opt.alpha!=null)c.globalAlpha=opt.alpha;
  FLAT=opt.ghost||null;
  const dk=x=>shade(x,-.42),bk=x=>shade(x,-.28);
  // capes and scarves hang behind everything
  if(!opt.portrait&&!opt.ghost&&(D.cape||id==='kitsune'))drawCape(c,f,sk,D,ox,oy);
  if(id==='graven'&&!opt.ghost)for(let i=0;i<5;i++){const a=G.tick*.03+i*1.256,r=52*s,p=[sk.sh[0]+Math.cos(a)*r,sk.sh[1]-10*s+Math.sin(a)*r*.35];if(Math.sin(a)<0){disc(c,p,5*s,'#2a2038');glowDot(c,p,12*s,'#c77dff55')}}
  // back arm and back leg (a shade darker: they are further away)
  drawLeg(c,sk.hb,sk.k2,sk.f2,s,B,D,true,face);
  drawArm(c,sk.sh2,sk.e2,sk.h2,s,B,D,true,f,2);
  drawLeg(c,sk.hf,sk.k1,sk.f1,s,B,D,false,face);
  drawTorso(c,sk,D,f);
  drawNeckHead(c,sk,D,f,opt);
  drawArm(c,sk.sh,sk.e1,sk.h1,s,B,D,false,f,1);
  if(D.armor&&!FLAT)drawPauldron(c,sk.sh,s,B,D,id,face);
  if(id==='graven'&&!opt.ghost)for(let i=0;i<5;i++){const a=G.tick*.03+i*1.256,r=52*s,p=[sk.sh[0]+Math.cos(a)*r,sk.sh[1]-10*s+Math.sin(a)*r*.35];if(Math.sin(a)>=0){disc(c,p,5*s,'#2a2038');glowDot(c,p,12*s,'#c77dff88')}}
  FLAT=null;
  if(f.flashT>0&&!opt.ghost){glowDot(c,[sk.sh[0],sk.sh[1]+20*s],95*s,'rgba(255,255,255,.75)',.9);glowDot(c,sk.hd,40*s,'rgba(255,255,255,.8)',.9)}
  c.restore();
  return sk;
}
function drawLeg(c,hp,k,fp,s,B,D,back,face){
  const L=B.leg,tube=D.tube,sc=back?(x=>shade(x,-.3)):(x=>x);
  const suit=sc(D.suit),dark=shade(suit,-.45),boot=sc(D.boot);
  if(tube){muscle(c,hp,k,10*s,10*s,9*s,suit,dark,{peak:.5});muscle(c,k,fp,9*s,9*s,8*s,suit,dark,{peak:.5});return}
  muscle(c,hp,k,12.5*s*L,13*s*L,8.8*s*L,suit,dark,{peak:.34,bias:.08});
  const kb=[lerp(k[0],fp[0],.42),lerp(k[1],fp[1],.42)];
  muscle(c,k,kb,8.8*s*L,9.6*s*L,8.2*s*L,suit,dark,{peak:.45,bias:-.12});
  muscle(c,kb,fp,8.6*s*L,8*s*L,6.2*s*L,boot,shade(boot,-.45),{peak:.2});
  // boot foot: points forward
  const ux=(fp[0]-k[0]),uy=(fp[1]-k[1]),ul=Math.hypot(ux,uy)||1;let fx=-uy/ul,fy=ux/ul;if(fx*face<0){fx=-fx;fy=-fy}
  const A=[fp[0]+ux/ul*2*s-fx*3*s,fp[1]+uy/ul*2*s-fy*3*s],Bp=[fp[0]+ux/ul*6*s+fx*15*s,fp[1]+uy/ul*6*s+fy*15*s];
  muscle(c,A,Bp,6.4*s,6.6*s,4.2*s,boot,shade(boot,-.45),{peak:.3});
}
function drawArm(c,sh,e,h,s,B,D,back,f,which){
  const A=B.arm,sc=back?(x=>shade(x,-.3)):(x=>x),suit=sc(D.suit),dark=shade(suit,-.45),glove=sc(D.glove);
  if(D.tube){muscle(c,sh,e,7.5*s,7.5*s,7*s,suit,dark,{peak:.5});muscle(c,e,h,7*s,7*s,6.5*s,suit,dark,{peak:.5});drawFist(c,e,h,s,glove,f,which);return}
  muscle(c,sh,e,10*s*A,9.6*s*A,6.8*s*A,suit,dark,{peak:.32,bias:.1,detail:D.armor&&f.id==='volt'?(cc,g)=>{cc.strokeStyle='rgba(127,224,255,.6)';cc.lineWidth=1.6;cc.beginPath();cc.moveTo(g.a[0],g.a[1]);cc.lineTo(g.b[0],g.b[1]);cc.stroke()}:null});
  const g=[lerp(e[0],h[0],.5),lerp(e[1],h[1],.5)];
  muscle(c,e,g,7*s*A,7.8*s*A,6.6*s*A,suit,dark,{peak:.35});
  muscle(c,g,h,7.4*s*A,6.8*s*A,5.4*s*A,glove,shade(glove,-.45),{peak:.25});
  if(f.id==='warden'&&!FLAT){c.fillStyle=back?'#20262f':'#2b3340';for(let i=0;i<3;i++){const t=.25+i*.2,p=[lerp(g[0],h[0],t),lerp(g[1],h[1],t)];const dx=h[0]-g[0],dy=h[1]-g[1],L=Math.hypot(dx,dy)||1,nx=-dy/L,ny=dx/L,sd=(nx*LIGHT[0]+ny*LIGHT[1])<0?1:-1;
    c.beginPath();c.moveTo(p[0]+nx*sd*6*s,p[1]+ny*sd*6*s);c.lineTo(p[0]+nx*sd*13*s+dx/L*3*s,p[1]+ny*sd*13*s+dy/L*3*s);c.lineTo(p[0]+nx*sd*6*s+dx/L*7*s,p[1]+ny*sd*6*s+dy/L*7*s);c.closePath();c.fill();c.strokeStyle=INK;c.lineWidth=1.4;c.stroke()}}
  drawFist(c,e,h,s,glove,f,which);
}
function drawFist(c,e,h,s,col,f,which){
  const dx=h[0]-e[0],dy=h[1]-e[1],ang=Math.atan2(dy,dx);
  if(f.id==='flux'&&which===1&&(f.rockArm||f.beast)&&!FLAT){c.save();c.translate(h[0],h[1]);c.rotate(ang);const r=f.rockArm?22*s:15*s;
    c.fillStyle='#3d5a2a';c.strokeStyle=INK;c.lineWidth=2;c.beginPath();for(let i=0;i<7;i++){const a=i/7*Math.PI*2,rr=r*(i%2?.78:1.08);c.lineTo(Math.cos(a)*rr,Math.sin(a)*rr)}c.closePath();c.fill();c.stroke();
    c.globalCompositeOperation='lighter';c.strokeStyle='#9dff4a';c.lineWidth=2;c.beginPath();c.moveTo(-r*.5,0);c.lineTo(r*.6,-r*.3);c.moveTo(-r*.2,r*.4);c.lineTo(r*.4,r*.2);c.stroke();c.restore();return}
  c.save();c.translate(h[0],h[1]);c.rotate(ang);
  c.beginPath();c.roundRect(-2*s,-6.2*s,13*s,12.4*s,4.5*s);c.fillStyle=FLAT||col;c.fill();
  if(!FLAT){c.save();c.clip();c.fillStyle=shade(col,-.42);c.fillRect(-2*s,1.5*s,14*s,6*s);c.restore();
    c.strokeStyle=INK;c.lineWidth=2;c.stroke();c.lineWidth=1.2;c.beginPath();c.moveTo(7*s,-5*s);c.lineTo(7*s,5*s);c.stroke()}
  if(f.id==='kitsune'&&(f.st==='attack'||f.st==='super'||f.blade)&&!FLAT){
    const g=c.createLinearGradient(0,0,52*s,0);g.addColorStop(0,'#eef2f8');g.addColorStop(1,'#9aa6c4');
    c.fillStyle='#ff7a1a';c.fillRect(9*s,-3*s,5*s,6*s);c.fillStyle=g;c.beginPath();c.moveTo(14*s,-2.4*s);c.lineTo(60*s,-.8*s);c.lineTo(66*s,1.6*s);c.lineTo(14*s,2.4*s);c.closePath();c.fill();c.strokeStyle=INK;c.lineWidth=1.2;c.stroke();
    c.globalCompositeOperation='lighter';c.strokeStyle='#ffb34799';c.lineWidth=2;c.beginPath();c.moveTo(16*s,0);c.lineTo(62*s,.5*s);c.stroke()}
  if(f.id==='volt'&&!FLAT){c.restore();glowDot(c,h,13*s,'#7fe0ff',.55);return}
  c.restore();
}
function drawPauldron(c,sh,s,B,D,id,face){
  const r=(id==='graven'?16:id==='warden'?10:12.5)*s*B.sh;
  c.save();c.translate(sh[0],sh[1]-2*s);c.scale(face,1);
  c.beginPath();if(id==='graven'){c.moveTo(-r*1.1,r*.3);c.quadraticCurveTo(-r,-r*1.1,r*.2,-r*1.05);c.lineTo(r*.6,-r*1.9);c.lineTo(r*.85,-r*.8);c.quadraticCurveTo(r*1.3,-r*.2,r*1.1,r*.45);c.closePath()}
  else c.ellipse(r*.15,-r*.15,r*1.05,r*.8,-.2,0,Math.PI*2);
  c.fillStyle=D.plate;c.fill();c.save();c.clip();c.fillStyle=shade(D.plate,-.4);c.fillRect(-r*2,r*.05,r*4,r*2);c.restore();c.strokeStyle=INK;c.lineWidth=2.2;c.stroke();
  c.strokeStyle='rgba(255,255,255,.4)';c.lineWidth=1.6;c.beginPath();c.arc(r*.05,-r*.2,r*.62,Math.PI*1.1,Math.PI*1.7);c.stroke();
  if(id==='volt'){c.globalCompositeOperation='lighter';c.strokeStyle='#7fe0ff';c.lineWidth=1.6;c.beginPath();c.moveTo(-r*.5,r*.15);c.lineTo(r*.7,r*.15);c.stroke()}
  c.restore();
}
function drawCape(c,f,sk,D,ox,oy){
  const s=sk.s,face=f.face,id=f.id;
  const anc=[sk.nk[0]-7*s*face+ox,sk.nk[1]+5*s+oy];
  const n=id==='kitsune'?6:8,len=id==='kitsune'?15*s:16.5*s;
  const pts=cloth(f,anc,n,len);
  c.save();c.translate(-ox,-oy);
  if(id==='kitsune'){c.lineCap='round';c.strokeStyle=INK;c.lineWidth=10*s;c.beginPath();c.moveTo(pts[0].x,pts[0].y);for(const q of pts)c.lineTo(q.x,q.y);c.stroke();
    c.strokeStyle='#ff7a1a';c.lineWidth=7*s;c.stroke();c.strokeStyle='#ffd08a';c.lineWidth=2*s;c.stroke();c.restore();return}
  const W0=12*s*sk.B.sh,grow=id==='graven'?5.2*s:4.4*s;
  const L=[],R=[];for(let i=0;i<pts.length;i++){const w=W0+i*grow,q=pts[i];const nx=i<pts.length-1?pts[i+1].y-q.y:q.y-pts[i-1].y,ny=i<pts.length-1?-(pts[i+1].x-q.x):-(q.x-pts[i-1].x),nl=Math.hypot(nx,ny)||1;
    L.push([q.x+nx/nl*w,q.y+ny/nl*w]);R.push([q.x-nx/nl*w,q.y-ny/nl*w])}
  const g=c.createLinearGradient(anc[0],anc[1],pts[n-1].x,pts[n-1].y);g.addColorStop(0,shade(D.cape,.12));g.addColorStop(1,D.cape);
  c.beginPath();c.moveTo(L[0][0],L[0][1]);for(const p of L)c.lineTo(p[0],p[1]);
  const lastL=L[n-1],lastR=R[n-1];for(let k=1;k<=4;k++){const t=k/4,x=lerp(lastL[0],lastR[0],t),y=lerp(lastL[1],lastR[1],t)+(k%2?10*s:0);c.lineTo(x,y)}
  for(let i=n-1;i>=0;i--)c.lineTo(R[i][0],R[i][1]);c.closePath();c.fillStyle=g;c.fill();
  c.save();c.clip();c.strokeStyle='rgba(0,0,0,.45)';c.lineWidth=3*s;for(let k=1;k<4;k++){c.beginPath();for(let i=0;i<n;i++){const x=lerp(L[i][0],R[i][0],k/4),y=lerp(L[i][1],R[i][1],k/4);i?c.lineTo(x,y):c.moveTo(x,y)}c.stroke()}
  c.strokeStyle='rgba(255,255,255,.08)';c.lineWidth=2*s;c.beginPath();for(let i=0;i<n;i++){const x=lerp(L[i][0],R[i][0],.62),y=lerp(L[i][1],R[i][1],.62);i?c.lineTo(x,y):c.moveTo(x,y)}c.stroke();c.restore();
  c.strokeStyle=INK;c.lineWidth=2.2;c.stroke();
  if(id==='graven'){c.strokeStyle='rgba(199,125,255,.6)';c.lineWidth=2;c.beginPath();for(let i=0;i<n;i++)i?c.lineTo(L[i][0],L[i][1]):c.moveTo(L[i][0],L[i][1]);c.stroke()}
  c.restore();
}
function drawTorso(c,sk,D,f){
  const {hip,u,nf,TO,s,B}=sk,id=f.id,face=f.face;
  const at=(t,o)=>[hip[0]+u[0]*TO*t+nf[0]*o*s,hip[1]+u[1]*TO*t+nf[1]*o*s];
  const ch=B.chest,ws=B.waist,sh=B.sh;
  const P=D.tube?[[0,12],[.3,12],[.6,12],[.85,12],[1,9],[1,-9],[.85,-12],[.6,-12],[.3,-12],[0,-12]]
    :[[0,14*ws],[.24,12.5*ws],[.48,17.5*ch],[.7,23*ch],[.88,19.5*sh],[1.01,7],[1.01,-7],[.9,-18*sh],[.7,-21*ch],[.48,-17*ch],[.26,-12.5*ws],[0,-15*ws]];
  const pts=P.map(([t,o])=>at(t,o));
  const path=()=>smoothClosed(c,pts);
  if(FLAT){c.fillStyle=FLAT;path();c.fill();return}
  const fwdShadow=(nf[0]*LIGHT[0]+nf[1]*LIGHT[1])<0?1:-1;
  c.save();path();c.fillStyle=D.suit;c.fill();c.clip();
  const quad=(t0,t1,o0,o1,col)=>{const q=[at(t0,o0),at(t0,o1),at(t1,o1),at(t1,o0)];c.beginPath();c.moveTo(...q[0]);for(const p of q)c.lineTo(...p);c.closePath();c.fillStyle=col;c.fill()};
  // costume panels
  if(id==='aerion'){quad(.68,1.1,-40,40,D.plate);c.fillStyle=D.suit;c.beginPath();c.moveTo(...at(.68,-40));c.lineTo(...at(.68,40));c.lineTo(...at(.84,40));c.lineTo(...at(.6,0));c.lineTo(...at(.84,-40));c.closePath();c.fill()}
  if(id==='volt'){c.beginPath();c.moveTo(...at(.5,2));c.lineTo(...at(.88,3));c.lineTo(...at(.88,19));c.lineTo(...at(.55,15));c.closePath();c.fillStyle=D.plate;c.fill();quad(.16,.48,-2,13,shade(D.suit,.08))}
  if(id==='warden'){quad(.46,.9,-6,22,D.plate);c.strokeStyle='rgba(0,0,0,.5)';c.lineWidth=1.5;c.beginPath();c.moveTo(...at(.68,-6));c.lineTo(...at(.68,22));c.stroke()}
  if(id==='graven'){quad(.42,.95,-30,30,D.plate);c.strokeStyle='rgba(0,0,0,.55)';c.lineWidth=2;for(const t of [.56,.7,.84]){c.beginPath();c.moveTo(...at(t,-30));c.lineTo(...at(t,30));c.stroke()}}
  if(id==='kitsune'){c.strokeStyle=D.plate;c.lineWidth=11*s;c.beginPath();c.moveTo(...at(.98,-14));c.lineTo(...at(.2,14));c.stroke();c.strokeStyle='#ff7a1a';c.lineWidth=4*s;c.beginPath();c.moveTo(...at(.98,-10));c.lineTo(...at(.24,16));c.stroke()}
  if(id==='flux'){quad(.15,1.1,-40,4,'#303650');c.strokeStyle='#6d3fe0';c.lineWidth=3*s;c.beginPath();c.moveTo(...at(.2,4));c.lineTo(...at(.98,5));c.stroke()}
  if(id==='flailo'){quad(.36,.44,-40,40,D.plate);quad(.6,.68,-40,40,D.plate)}
  // shadow side, then belt
  c.save();c.translate(nf[0]*fwdShadow*14*s*ch,nf[1]*fwdShadow*14*s*ch);path();c.fillStyle='rgba(0,0,0,.38)';c.fill();c.restore();
  quad(.04,.15,-40,40,D.belt);c.strokeStyle='rgba(0,0,0,.45)';c.lineWidth=1.5;c.beginPath();c.moveTo(...at(.04,-40));c.lineTo(...at(.04,40));c.moveTo(...at(.15,-40));c.lineTo(...at(.15,40));c.stroke();
  if(id==='warden'){c.fillStyle='#6b5a2c';for(const o of [-10,0,10]){const p=at(.1,o);c.fillRect(p[0]-3*s,p[1]-4*s,6*s,8*s)}}
  // anatomy lines (muscle suits) or panel lines (armour)
  c.strokeStyle='rgba(0,0,0,.42)';c.lineWidth=1.6;c.lineCap='round';
  if(!D.armor&&!D.tube){c.beginPath();c.moveTo(...at(.8,2));c.quadraticCurveTo(...at(.6,10*ch),...at(.66,18*ch));c.stroke();
    for(const t of [.28,.37,.46]){c.beginPath();c.moveTo(...at(t,3));c.lineTo(...at(t,10*ws));c.stroke()}
    c.beginPath();c.moveTo(...at(.22,2));c.lineTo(...at(.6,3));c.stroke()}
  // highlight on the lit side
  c.strokeStyle='rgba(255,255,255,.22)';c.lineWidth=3*s;c.beginPath();const ls=-fwdShadow;c.moveTo(...at(.3,ls*10));c.quadraticCurveTo(...at(.6,ls*15*ch),...at(.85,ls*12*sh));c.stroke();
  c.restore();
  drawEmblem(c,at,D,f,s);
  path();c.strokeStyle=INK;c.lineWidth=2.6;c.lineJoin='round';c.stroke();
  if(RIM.on){c.save();c.globalCompositeOperation='lighter';c.strokeStyle=RIM.col;c.globalAlpha=.4;c.lineWidth=1.5;c.beginPath();const side=fwdShadow;
    P.filter(([t,o])=>Math.sign(o)===side).forEach(([t,o],i)=>{const p=at(t,o);i?c.lineTo(...p):c.moveTo(...p)});c.stroke();c.restore()}
}
function drawEmblem(c,at,D,f,s){
  const id=f.id,p=at(.74,9),q=at(.74,8);
  c.save();c.translate(p[0],p[1]);const ang=Math.atan2(at(1,0)[1]-at(0,0)[1],at(1,0)[0]-at(0,0)[0])+Math.PI/2;c.rotate(ang);c.scale(f.face,1);
  c.lineJoin='round';
  if(id==='warden'){c.globalCompositeOperation='lighter';c.shadowColor='#3ff0e0';c.shadowBlur=12;c.strokeStyle='#7ffcf0';c.lineWidth=2.2;c.beginPath();c.moveTo(-9*s,0);c.quadraticCurveTo(0,-7*s,9*s,0);c.quadraticCurveTo(0,7*s,-9*s,0);c.stroke();c.beginPath();c.arc(0,0,2.6*s,0,7);c.fillStyle='#7ffcf0';c.fill()}
  if(id==='volt'){c.globalCompositeOperation='lighter';c.shadowColor='#7fe0ff';c.shadowBlur=20;c.fillStyle='#c8f4ff';c.beginPath();for(let i=0;i<6;i++){const a=i/6*Math.PI*2+Math.PI/6;c.lineTo(Math.cos(a)*6.5*s,Math.sin(a)*6.5*s)}c.closePath();c.fill();c.strokeStyle='#0a214c';c.lineWidth=1.4;c.stroke()}
  if(id==='flux'||f.beast){c.globalCompositeOperation='lighter';c.shadowColor='#9dff4a';c.shadowBlur=16;c.fillStyle='#c8ff8a';c.beginPath();c.moveTo(0,-8*s);c.lineTo(5*s,0);c.lineTo(0,8*s);c.lineTo(-5*s,0);c.closePath();c.fill()}
  if(id==='aerion'){c.fillStyle='#ffd86a';c.strokeStyle=INK;c.lineWidth=1.6;c.beginPath();c.moveTo(-11*s,-4*s);c.lineTo(0,5*s);c.lineTo(11*s,-4*s);c.lineTo(6*s,-4*s);c.lineTo(0,1*s);c.lineTo(-6*s,-4*s);c.closePath();c.fill();c.stroke()}
  if(id==='graven'){c.globalCompositeOperation='lighter';c.shadowColor='#c77dff';c.shadowBlur=16;c.strokeStyle='#e0b3ff';c.lineWidth=2.4;c.beginPath();c.arc(0,0,7*s,0,7);c.stroke();c.globalCompositeOperation='source-over';c.shadowBlur=0;c.fillStyle='#0b0414';c.beginPath();c.arc(0,0,4*s,0,7);c.fill()}
  if(id==='flailo'){c.scale(f.face,1);c.fillStyle='#a8360a';c.font=`700 ${10*s}px Rajdhani, Impact, sans-serif`;c.textAlign='center';c.textBaseline='middle';c.fillText('SALE!',0,6*s)}
  c.restore();
}
function headPath(c,r){c.beginPath();c.moveTo(-r*.82,r*.3);c.bezierCurveTo(-r*1.05,-r*.62,-r*.42,-r*1.16,r*.22,-r*1.08);c.bezierCurveTo(r*.86,-r*1,r*1.02,-r*.38,r*.98,r*.02);
  c.lineTo(r*.94,r*.42);c.quadraticCurveTo(r*.66,r*.98,r*.08,r*.98);c.quadraticCurveTo(-r*.56,r*.92,-r*.82,r*.3);c.closePath()}
function drawNeckHead(c,sk,D,f,opt){
  const {hd,nk,s}=sk,r=sk.HR,face=f.face,id=f.id;
  const skinOrSuit=['kid','hero'].includes(D.head)?D.skin:D.suit;
  if(!D.tube)muscle(c,[nk[0]-(hd[0]-nk[0])*.15,nk[1]-(hd[1]-nk[1])*.15],[lerp(nk[0],hd[0],.7),lerp(nk[1],hd[1],.7)],6.4*s*sk.B.sh,6*s,5.6*s,skinOrSuit,shade(skinOrSuit,-.4),{peak:.5});
  const ang=Math.atan2(hd[1]-nk[1],hd[0]-nk[0])+Math.PI/2;
  c.save();c.translate(hd[0],hd[1]);c.rotate(ang);c.scale(face,1);
  if(FLAT){headPath(c,r*1.05);c.fillStyle=FLAT;c.fill();c.restore();return}
  const shX=(LIGHT[0]*face<0?1:-1)*r*.6; // shadow falls on the side away from the light
  const cel=(col,pathFn)=>{c.save();pathFn();c.fillStyle=col;c.fill();c.clip();c.translate(shX,r*.1);pathFn();c.fillStyle=shade(col,-.42);c.fill();c.restore();pathFn();c.strokeStyle=INK;c.lineWidth=2.3;c.stroke()};
  const glowFill=(col,blur,fn)=>{c.save();c.globalCompositeOperation='lighter';c.shadowColor=col;c.shadowBlur=blur;c.fillStyle=col;fn();c.fill();c.restore()};
  if(D.head==='cowl'){ // armoured cowl, exposed jaw, angled brow fins, glowing visor slit
    cel(D.suit,()=>{headPath(c,r*1.08)});
    c.save();headPath(c,r*1.08);c.clip();c.fillStyle=D.skin;c.beginPath();c.moveTo(r*.05,r*.35);c.lineTo(r*1.1,r*.2);c.lineTo(r*1.1,r*1.2);c.lineTo(r*.05,r*1.2);c.closePath();c.fill();
    c.fillStyle=shade(D.skin,-.35);c.fillRect(r*.05,r*.75,r*1.1,r*.4);c.restore();headPath(c,r*1.08);c.strokeStyle=INK;c.lineWidth=2.3;c.stroke();
    c.strokeStyle=INK;c.lineWidth=1.6;c.beginPath();c.moveTo(r*.35,r*.62);c.lineTo(r*.82,r*.6);c.stroke();
    c.fillStyle=D.plate;c.beginPath();c.moveTo(-r*.3,-r*.95);c.lineTo(-r*.05,-r*1.55);c.lineTo(r*.25,-r*1.02);c.closePath();c.fill();c.strokeStyle=INK;c.lineWidth=1.8;c.stroke();
    c.fillStyle='#05070a';c.beginPath();c.moveTo(-r*.05,-r*.32);c.lineTo(r*1.02,-r*.36);c.lineTo(r*.98,-r*.04);c.lineTo(r*.05,-r*.02);c.closePath();c.fill();
    glowFill('#7ffcf0',16,()=>{c.beginPath();c.moveTo(r*.2,-r*.27);c.lineTo(r*.96,-r*.3);c.lineTo(r*.94,-r*.13);c.lineTo(r*.25,-r*.12);c.closePath()});
  }else if(D.head==='helm'){ // smooth helmet, white faceplate, cyan visor, crest
    cel(D.suit,()=>headPath(c,r*1.08));
    c.save();headPath(c,r*1.08);c.clip();c.fillStyle=D.plate;c.beginPath();c.moveTo(r*.05,-r*.5);c.lineTo(r*1.2,-r*.6);c.lineTo(r*1.2,r*1.2);c.lineTo(r*.3,r*1.2);c.lineTo(-r*.05,r*.2);c.closePath();c.fill();
    c.fillStyle=shade(D.plate,-.35);c.fillRect(r*.2,r*.55,r,r*.7);c.restore();headPath(c,r*1.08);c.strokeStyle=INK;c.lineWidth=2.3;c.stroke();
    c.strokeStyle=INK;c.lineWidth=1.5;c.beginPath();c.moveTo(r*.3,r*.5);c.lineTo(r*1,r*.42);c.moveTo(r*.05,-r*.5);c.lineTo(-r*.05,r*.2);c.stroke();
    c.fillStyle='#081530';c.beginPath();c.moveTo(r*.05,-r*.38);c.lineTo(r*1.02,-r*.42);c.lineTo(r*.98,-r*.05);c.lineTo(r*.1,-r*.04);c.closePath();c.fill();
    glowFill('#9ff0ff',18,()=>{c.beginPath();c.moveTo(r*.2,-r*.33);c.lineTo(r*.96,-r*.36);c.lineTo(r*.94,-r*.14);c.lineTo(r*.22,-r*.13);c.closePath()});
    c.fillStyle=D.plate;c.beginPath();c.moveTo(-r*.55,-r*.85);c.lineTo(-r*.15,-r*1.45);c.lineTo(r*.25,-r*1.0);c.closePath();c.fill();c.strokeStyle=INK;c.lineWidth=1.8;c.stroke();
  }else if(D.head==='kid'||D.head==='hero'){ // face, hair, (Aerion) a red domino mask
    cel(D.skin,()=>headPath(c,r));
    c.strokeStyle=INK;c.lineWidth=1.5;c.beginPath();c.moveTo(r*.94,r*.05);c.lineTo(r*1.08,r*.2);c.lineTo(r*.93,r*.3);c.stroke(); // nose
    c.beginPath();c.moveTo(r*.5,r*.6);c.lineTo(r*.86,r*.56);c.stroke(); // mouth
    c.beginPath();c.arc(-r*.2,r*.05,r*.22,0,7);c.stroke(); // ear
    if(D.head==='hero'){c.fillStyle='#b4202a';c.beginPath();c.moveTo(r*.12,-r*.34);c.lineTo(r*1.04,-r*.4);c.lineTo(r*1.02,r*.0);c.lineTo(r*.16,r*.05);c.closePath();c.fill();c.strokeStyle=INK;c.lineWidth=1.6;c.stroke();
      c.fillStyle='#fff';c.beginPath();c.moveTo(r*.5,-r*.26);c.lineTo(r*.9,-r*.28);c.lineTo(r*.82,-r*.1);c.lineTo(r*.52,-r*.1);c.closePath();c.fill()}
    else{c.fillStyle='#fff';c.beginPath();c.ellipse(r*.66,-r*.18,r*.17,r*.11,0,0,7);c.fill();c.fillStyle=f.beast?'#9dff4a':'#1a120c';c.beginPath();c.arc(r*.74,-r*.18,r*.08,0,7);c.fill();
      c.strokeStyle=INK;c.lineWidth=2;c.beginPath();c.moveTo(r*.45,-r*.4);c.lineTo(r*.88,-r*.36);c.stroke()}
    // hair
    c.fillStyle=D.hair;c.strokeStyle=INK;c.lineWidth=2;c.beginPath();
    if(D.head==='hero'){c.moveTo(-r*.95,r*.25);c.bezierCurveTo(-r*1.35,-r*1.1,r*.1,-r*1.6,r*.95,-r*.95);c.lineTo(r*.75,-r*.62);c.quadraticCurveTo(r*.2,-r*.85,-r*.3,-r*.5);c.lineTo(-r*.55,r*.1);c.closePath()}
    else{c.moveTo(-r*.95,r*.2);const sp=[[-1.25,-.6],[-.9,-.75],[-.95,-1.35],[-.45,-1.05],[-.2,-1.55],[.15,-1.1],[.55,-1.45],[.6,-.95],[1.1,-.95],[.8,-.55]];
      for(const [x,y] of sp)c.lineTo(r*x,r*y);c.quadraticCurveTo(r*.2,-r*.7,-r*.3,-r*.45);c.lineTo(-r*.55,r*.1);c.closePath()}
    c.fill();c.stroke();c.strokeStyle='rgba(255,255,255,.35)';c.lineWidth=2;c.beginPath();c.moveTo(-r*.6,-r*.75);c.quadraticCurveTo(-r*.1,-r*1.05,r*.45,-r*.95);c.stroke();
    if(f.beast){c.save();c.globalCompositeOperation='lighter';c.shadowColor='#9dff4a';c.shadowBlur=14;c.fillStyle='#c8ff8a';c.fillRect(r*.5,-r*.25,r*.4,r*.14);c.restore()}
  }else if(D.head==='fox'){ // hood, white fox mask with orange marks
    cel(D.suit,()=>headPath(c,r*1.08));
    c.fillStyle=D.suit;c.beginPath();c.moveTo(-r*.7,-r*.7);c.quadraticCurveTo(-r*1.5,-r*.6,-r*1.7,r*.3);c.quadraticCurveTo(-r*1.2,-r*.1,-r*.8,r*.1);c.closePath();c.fill();c.strokeStyle=INK;c.lineWidth=1.8;c.stroke();
    const mask=()=>{c.beginPath();c.moveTo(-r*.05,-r*.75);c.quadraticCurveTo(r*.9,-r*.95,r*1.5,r*.28);c.quadraticCurveTo(r*.9,r*.82,r*.05,r*.62);c.closePath()};
    cel('#f4efe8',mask);
    for(const x of [-.05,.4]){c.fillStyle='#f4efe8';c.beginPath();c.moveTo(r*x,-r*.85);c.lineTo(r*(x+.22),-r*1.65);c.lineTo(r*(x+.45),-r*.86);c.closePath();c.fill();c.strokeStyle=INK;c.lineWidth=1.8;c.stroke();c.fillStyle='#ff7a1a';c.beginPath();c.moveTo(r*(x+.1),-r*.92);c.lineTo(r*(x+.22),-r*1.4);c.lineTo(r*(x+.34),-r*.92);c.closePath();c.fill()}
    c.strokeStyle='#ff7a1a';c.lineWidth=2.6;c.lineCap='round';c.beginPath();c.moveTo(r*.35,-r*.35);c.lineTo(r*.95,-r*.12);c.moveTo(r*.4,r*.18);c.lineTo(r*1.05,r*.3);c.stroke();
    glowFill('#ffcf7a',10,()=>{c.beginPath();c.moveTo(r*.52,-r*.2);c.lineTo(r*.88,-r*.12);c.lineTo(r*.56,-r*.06);c.closePath()});
  }else if(D.head==='crown'){ // tyrant's helm: spiked crown, jaw guard, glowing eyes
    const helm=()=>{c.beginPath();c.moveTo(-r*.95,r*.95);c.lineTo(-r*1.1,-r*.3);c.quadraticCurveTo(-r*1.05,-r*1.05,-r*.35,-r*1.2);c.lineTo(-r*.15,-r*1.75);c.lineTo(r*.15,-r*1.15);
      c.quadraticCurveTo(r*.9,-r*1.05,r*1.05,-r*.35);c.lineTo(r*1.12,r*.35);c.lineTo(r*.75,r*1.1);c.lineTo(r*.2,r*1.0);c.closePath()};
    c.fillStyle=shade(D.plate,-.2);c.strokeStyle=INK;c.lineWidth=2;c.beginPath();c.moveTo(-r*.6,-r*.75);c.quadraticCurveTo(-r*1.6,-r*1.0,-r*1.75,-r*2.0);c.quadraticCurveTo(-r*1.2,-r*1.3,-r*.35,-r*1.05);c.closePath();c.fill();c.stroke();
    cel(D.plate,helm);
    c.fillStyle='#0a0412';c.beginPath();c.moveTo(r*.05,-r*.32);c.lineTo(r*1.02,-r*.36);c.lineTo(r*.96,r*.08);c.lineTo(r*.1,r*.02);c.closePath();c.fill();
    glowFill('#e9c2ff',18,()=>{c.beginPath();c.moveTo(r*.3,-r*.24);c.lineTo(r*.95,-r*.27);c.lineTo(r*.32,-r*.08);c.closePath()});
    c.strokeStyle=INK;c.lineWidth=1.6;for(const y of [.35,.55,.75]){c.beginPath();c.moveTo(r*.25,r*y);c.lineTo(r*.95,r*(y-.05));c.stroke()}
  }else{ // flailo: tube-man face
    cel(D.suit,()=>{c.beginPath();c.ellipse(r*.1,0,r*.95,r*1.15,0,0,7)});
    const t=G.tick*.4;c.fillStyle=D.plate;for(let i=0;i<4;i++){c.save();c.translate(-r*.4+i*r*.32,-r*1.05);c.rotate(Math.sin(t+i)*.6-.2);c.fillRect(-r*.09,-r*.7,r*.18,r*.72);c.strokeStyle=INK;c.lineWidth=1.2;c.strokeRect(-r*.09,-r*.7,r*.18,r*.72);c.restore()}
    c.fillStyle='#fff';c.beginPath();c.arc(r*.12,-r*.25,r*.3,0,7);c.arc(r*.72,-r*.22,r*.26,0,7);c.fill();c.strokeStyle=INK;c.lineWidth=1.6;c.stroke();
    c.fillStyle='#111';c.beginPath();c.arc(r*.2+Math.sin(t)*r*.06,-r*.22,r*.12,0,7);c.arc(r*.78+Math.sin(t)*r*.06,-r*.2,r*.11,0,7);c.fill();
    c.strokeStyle='#5a1a02';c.lineWidth=2.5;c.beginPath();c.arc(r*.4,r*.2,r*.42,.15,Math.PI-.4);c.stroke();
  }
  c.restore();
}

// ---------------------------------------------------------------- stages (pre-rendered layers + live effects)
const LAYERS=[];
function mkCanvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c}
function buildStages(){
  // stage 0: Harbor Rooftop rooftop at night
  const s0={};
  s0.sky=mkCanvas(W,H);{const c=s0.sky.getContext('2d');const g=c.createLinearGradient(0,0,0,H);g.addColorStop(0,'#0a0420');g.addColorStop(.55,'#2a0b45');g.addColorStop(.8,'#6b1050');g.addColorStop(1,'#ff4d6d');c.fillStyle=g;c.fillRect(0,0,W,H);
    for(let i=0;i<160;i++){c.fillStyle=`rgba(255,255,255,${Math.random()*.6})`;c.fillRect(Math.random()*W,Math.random()*H*.5,1.4,1.4)}
    const m=[W*.78,H*.2];const mg=c.createRadialGradient(m[0],m[1],10,m[0],m[1],180);mg.addColorStop(0,'#ffe9f2');mg.addColorStop(.18,'#ffd0e0');mg.addColorStop(.22,'rgba(255,120,170,.35)');mg.addColorStop(1,'rgba(0,0,0,0)');c.fillStyle=mg;c.fillRect(0,0,W,H);
    c.fillStyle='#ffeef5';c.beginPath();c.arc(m[0],m[1],38,0,7);c.fill();c.fillStyle='rgba(200,150,190,.35)';c.beginPath();c.arc(m[0]-10,m[1]-6,8,0,7);c.arc(m[0]+12,m[1]+10,5,0,7);c.fill()}
  s0.far=skyline(2600,H,'#2d0f4a','#3c1660',.25,60,[160,330],'far');
  s0.mid=skyline(2900,H,'#12061f','#1c0a30',.6,34,[210,470],'mid');
  s0.near=skyline(3200,H,'#07030d','#0c0616',1,22,[300,560],'near');
  // stage 1: Orbital Forge
  const s1={};
  s1.sky=mkCanvas(W,H);{const c=s1.sky.getContext('2d');const g=c.createLinearGradient(0,0,0,H);g.addColorStop(0,'#02030a');g.addColorStop(1,'#0b1430');c.fillStyle=g;c.fillRect(0,0,W,H);
    for(let i=0;i<380;i++){const a=Math.random();c.fillStyle=`rgba(${200+a*55|0},${210+a*45|0},255,${Math.random()*.9})`;c.fillRect(Math.random()*W,Math.random()*H,a>.97?2.2:1.2,a>.97?2.2:1.2)}
    const n=c.createRadialGradient(W*.25,H*.35,20,W*.25,H*.35,420);n.addColorStop(0,'rgba(120,60,200,.35)');n.addColorStop(1,'rgba(0,0,0,0)');c.fillStyle=n;c.fillRect(0,0,W,H);
    const p=[W*.7,H*.95],R=520;const pg=c.createRadialGradient(p[0]-160,p[1]-260,40,p[0],p[1],R);pg.addColorStop(0,'#6fb7ff');pg.addColorStop(.45,'#2b5fae');pg.addColorStop(.85,'#0d1d47');pg.addColorStop(1,'#071030');
    c.fillStyle=pg;c.beginPath();c.arc(p[0],p[1],R,0,7);c.fill();c.strokeStyle='rgba(140,210,255,.65)';c.lineWidth=6;c.beginPath();c.arc(p[0],p[1],R+3,Math.PI*1.05,Math.PI*1.95);c.stroke();
    c.globalAlpha=.25;c.fillStyle='#e6f3ff';for(let i=0;i<24;i++){c.beginPath();c.ellipse(p[0]+rnd(-400,300),p[1]-rnd(100,480),rnd(30,120),rnd(6,14),rnd(-.3,.3),0,7);c.fill()}c.globalAlpha=1}
  s1.far=station(2600,H,'#1a2340',.3,'far');s1.mid=station(2900,H,'#0f1527',.65,'mid');s1.near=station(3200,H,'#070a14',1,'near');
  LAYERS[0]=s0;LAYERS[1]=s1;LAYERS[2]=s0;
}
function skyline(w,h,c1,c2,lit,step,hr,kind){
  const cv=mkCanvas(w,h),c=cv.getContext('2d');let x=0;
  const signs=['NOVA','24H','LUMEN','ARC','ZEN','HYPER','KAI'],sc=['#ff3d6e','#3ff0e0','#ffcc33','#a06bff'];
  while(x<w){const bw=rnd(step*1.6,step*4),bh=rnd(hr[0],hr[1]),top=h-bh-(kind==='near'?40:kind==='mid'?110:170);
    const g=c.createLinearGradient(0,top,0,h);g.addColorStop(0,c2);g.addColorStop(1,c1);c.fillStyle=g;c.fillRect(x,top,bw,h-top);
    if(Math.random()<.4){c.fillRect(x+bw*.4,top-rnd(20,70),3,rnd(20,70))}
    if(Math.random()<.35){c.beginPath();c.moveTo(x,top);c.lineTo(x+bw/2,top-rnd(14,40));c.lineTo(x+bw,top);c.fill()}
    const win=kind==='far'?3:kind==='mid'?4:5;
    for(let wy=top+12;wy<h-20;wy+=win*3.2)for(let wx=x+6;wx<x+bw-6;wx+=win*2.6){if(Math.random()<lit*.32){c.fillStyle=Math.random()<.7?`rgba(255,${190+Math.random()*50|0},${140+Math.random()*60|0},${.25+lit*.5})`:`rgba(120,220,255,${.2+lit*.4})`;c.fillRect(wx,wy,win,win*1.3)}}
    if(kind!=='far'&&Math.random()<.22){const t=pick(signs),col=pick(sc),fs=kind==='near'?30:20;c.save();c.font=`600 ${fs}px Rajdhani, Impact, sans-serif`;c.shadowColor=col;c.shadowBlur=18;c.fillStyle=col;
      if(Math.random()<.5){c.translate(x+bw/2,top+30);c.rotate(Math.PI/2);c.fillText(t,0,0)}else c.fillText(t,x+6,top+26+fs);c.restore()}
    x+=bw+rnd(2,step*.6)}
  return cv;
}
function station(w,h,col,lit,kind){
  const cv=mkCanvas(w,h),c=cv.getContext('2d');c.fillStyle=col;c.strokeStyle=col;
  const base=h-(kind==='near'?60:kind==='mid'?150:230);
  for(let x=0;x<w;x+=rnd(120,260)){const tw=rnd(40,110),th=rnd(80,kind==='near'?380:300);c.fillRect(x,base-th,tw,th+400);
    c.lineWidth=3;c.beginPath();c.moveTo(x+tw/2,base-th);c.lineTo(x+tw/2,base-th-rnd(30,90));c.stroke();
    for(let y=base-th+10;y<base;y+=14){if(Math.random()<.5*lit){c.fillStyle=Math.random()<.5?'rgba(255,150,60,.55)':'rgba(120,200,255,.5)';c.fillRect(x+6,y,tw-12,3);c.fillStyle=col}}
    if(Math.random()<.4){c.lineWidth=kind==='near'?8:5;c.beginPath();c.moveTo(x,base-th*.6);c.lineTo(x+rnd(150,300),base-th*.6-rnd(-40,40));c.stroke()}}
  c.fillRect(0,base,w,h);
  if(kind!=='far'){c.strokeStyle='rgba(255,140,60,.25)';c.lineWidth=2;for(let x=0;x<w;x+=60){c.beginPath();c.moveTo(x,base);c.lineTo(x+30,base-24);c.lineTo(x+60,base);c.stroke()}}
  return cv;
}
const RAIN=Array.from({length:140},()=>({x:Math.random()*W,y:Math.random()*H,s:rnd(14,24)}));
const SPARKS=Array.from({length:50},()=>({x:Math.random()*W,y:rnd(H*.6,H),v:rnd(.5,2)}));
function drawBackground(c){
  const L=LAYERS[G.stage],cx=G.cam.x,z=G.cam.z,cy=G.cam.y;
  c.drawImage(L.sky,0,Math.min(0,cy*.05),W,H);
  const lay=(img,f,yo)=>{const ox=-(cx-STAGE_W/2)*f-(img.width-W)/2;c.drawImage(img,ox,yo-cy*f*.5)};
  if(G.stage!==1){
    // searchlights
    c.save();c.globalCompositeOperation='lighter';for(let i=0;i<3;i++){const a=Math.sin(G.tick*.008+i*2.1)*.5-Math.PI/2,bx=W*(.2+i*.3);const g=c.createLinearGradient(bx,H,bx+Math.cos(a)*700,H+Math.sin(a)*700);g.addColorStop(0,'rgba(255,120,200,.18)');g.addColorStop(1,'rgba(255,120,200,0)');c.fillStyle=g;c.beginPath();c.moveTo(bx,H);c.lineTo(bx+Math.cos(a-.05)*900,H+Math.sin(a-.05)*900);c.lineTo(bx+Math.cos(a+.05)*900,H+Math.sin(a+.05)*900);c.fill()}c.restore();
    lay(L.far,.15,0);
    c.fillStyle='rgba(120,30,90,.18)';c.fillRect(0,H*.55,W,H*.45);
    lay(L.mid,.35,10);lay(L.near,.6,30);
  }else{
    lay(L.far,.12,0);lay(L.mid,.32,10);lay(L.near,.55,30);
    c.save();c.globalCompositeOperation='lighter';for(const s of SPARKS){s.y-=s.v;s.x+=Math.sin(G.tick*.05+s.y*.02)*.4;if(s.y<H*.45){s.y=H;s.x=Math.random()*W}c.fillStyle=`rgba(255,${140+(s.v*40|0)},60,${.6*(s.y-H*.45)/(H*.55)})`;c.fillRect(s.x,s.y,2,2)}c.restore();
  }
}
function drawFloor(c){ // in world space
  const y=GROUND;
  if(G.stage!==1){
    const g=c.createLinearGradient(0,y,0,y+260);g.addColorStop(0,'#1d1626');g.addColorStop(1,'#07050b');c.fillStyle=g;c.fillRect(-400,y,STAGE_W+800,300);
    c.save();c.globalCompositeOperation='lighter';
    for(let x=-400;x<STAGE_W+400;x+=140){const col=['rgba(255,61,110,.10)','rgba(63,240,224,.08)','rgba(255,204,51,.07)'][(((x/140|0)%3)+3)%3];const gg=c.createLinearGradient(0,y,0,y+200);gg.addColorStop(0,col);gg.addColorStop(1,'rgba(0,0,0,0)');c.fillStyle=gg;c.fillRect(x+30,y,18,200)}
    c.restore();
    c.strokeStyle='rgba(255,255,255,.07)';c.lineWidth=2;for(let x=-400;x<STAGE_W+400;x+=180){c.beginPath();c.moveTo(x,y);c.lineTo(x-60,y+260);c.stroke()}
    c.fillStyle='#2a2135';c.fillRect(-400,y-4,STAGE_W+800,6);
    // rooftop props: vents, antenna, water tank at the edges
    for(const px of [40,STAGE_W-120]){c.fillStyle='#120d1a';c.fillRect(px,y-150,80,150);c.fillStyle='#1d1527';c.fillRect(px-10,y-160,100,14);c.fillStyle='#0b0811';for(let i=0;i<4;i++)c.fillRect(px+8,y-130+i*30,64,6)}
  }else{
    const g=c.createLinearGradient(0,y,0,y+260);g.addColorStop(0,'#1a1f2e');g.addColorStop(1,'#05070d');c.fillStyle=g;c.fillRect(-400,y,STAGE_W+800,300);
    c.save();c.globalCompositeOperation='lighter';const lg=c.createLinearGradient(0,y+30,0,y+260);lg.addColorStop(0,'rgba(255,110,30,.0)');lg.addColorStop(1,'rgba(255,110,30,.45)');c.fillStyle=lg;
    for(let x=-400;x<STAGE_W+400;x+=60)c.fillRect(x,y+24,44,240);c.restore();
    c.fillStyle='#0a0d16';for(let x=-400;x<STAGE_W+400;x+=60)c.fillRect(x+44,y+20,16,260);
    c.fillStyle='#3a4560';c.fillRect(-400,y-4,STAGE_W+800,8);c.fillStyle='rgba(120,200,255,.6)';for(let x=-400;x<STAGE_W+400;x+=90)c.fillRect(x,y-3,30,2);
  }
}
function drawRain(c){if(G.stage===1)return;c.save();c.strokeStyle='rgba(200,180,255,.22)';c.lineWidth=1.2;c.beginPath();
  for(const r of RAIN){r.y+=r.s;r.x-=r.s*.25;if(r.y>H){r.y=-20;r.x=Math.random()*W*1.2}c.moveTo(r.x,r.y);c.lineTo(r.x+4,r.y-14)}c.stroke();c.restore()}

// ---------------------------------------------------------------- stage prop (Injustice-style interactable)
function resetProp(){G.prop={x:STAGE_W/2+(Math.random()<.5?-1:1)*rnd(120,260),y:GROUND,alive:true,kind:G.stage===1?'coil':'tank'}}
// "GRAB" with keycap badges: U for player 1, ' for player 2 (2-player only)
function grabPrompt(c){const keys=G.mode==='2p'?['U',"'"]:['U'];c.font=fnt(700,15);c.textBaseline='middle';
  const tw=c.measureText('GRAB').width,kw=22,gap=6,w=tw+gap+keys.length*(kw+4);let x=-w/2;const y=-98;
  c.fillStyle='rgba(8,10,16,.55)';c.beginPath();c.roundRect(x-8,y-14,w+16,28,6);c.fill();
  c.fillStyle='rgba(255,255,255,.92)';c.textAlign='left';c.fillText('GRAB',x,y+1);x+=tw+gap;
  for(const k of keys){c.fillStyle='rgba(255,255,255,.12)';c.strokeStyle='rgba(255,255,255,.7)';c.lineWidth=1.2;c.beginPath();c.roundRect(x,y-10,kw,20,4);c.fill();c.stroke();
    c.fillStyle='#fff';c.textAlign='center';c.fillText(k,x+kw/2,y+1);x+=kw+4}
  c.textBaseline='alphabetic'}
function drawProp(c,promptOnly){
  const p=G.prop;if(!p||!p.alive)return;
  c.save();c.translate(p.x,p.y);
  if(promptOnly){if(G.F.some(f=>Math.abs(f.x-p.x)<110&&f.grounded)){grabPrompt(c)}c.restore();return}
  if(p.kind==='tank'){c.fillStyle='#2a1d36';c.strokeStyle='#05060a';c.lineWidth=2;c.beginPath();c.roundRect(-26,-70,52,70,8);c.fill();c.stroke();
    c.fillStyle='#ff3d6e';c.fillRect(-26,-46,52,8);c.fillStyle='#ffcc33';c.font='600 14px Rajdhani, sans-serif';c.textAlign='center';c.fillText('FUEL',0,-16)}
  else{c.fillStyle='#1e2638';c.strokeStyle='#05060a';c.lineWidth=2;c.beginPath();c.roundRect(-22,-78,44,78,6);c.fill();c.stroke();
    c.globalCompositeOperation='lighter';const a=.6+Math.sin(G.tick*.2)*.3;glowDot(c,[0,-48],34,`rgba(255,130,40,${a})`);c.strokeStyle='#ffb070';c.beginPath();for(let i=0;i<5;i++){c.moveTo(-14,-70+i*12);c.lineTo(14,-64+i*12)}c.stroke()}
  if(G.F.some(f=>Math.abs(f.x-p.x)<110&&f.grounded)){c.globalCompositeOperation='source-over';grabPrompt(c)}
  c.restore();
}

// ---------------------------------------------------------------- effects
function fx(o){G.fx.push(Object.assign({t:0,life:20},o))}
function sparks(x,y,col,n=14,sp=9){for(let i=0;i<n;i++){const a=rnd(0,Math.PI*2),v=rnd(sp*.3,sp);fx({k:'spark',x,y,vx:Math.cos(a)*v,vy:Math.sin(a)*v-2,col,life:rnd(12,24)})}}
function burst(x,y,col,big){fx({k:'ring',x,y,col,life:big?22:14,r:big?120:60});fx({k:'star',x,y,col,life:big?12:8,r:big?110:60});sparks(x,y,col,big?26:14,big?14:9)}
function dust(x,y,n=8){for(let i=0;i<n;i++)fx({k:'dust',x:x+rnd(-20,20),y,vx:rnd(-3,3),vy:rnd(-2.5,-.5),life:rnd(18,32),r:rnd(8,16)})}
function text(x,y,s,col,size=34){fx({k:'text',x,y,s,col,life:46,size})}
function updFx(){for(const e of G.fx){e.t++;if(e.vx!=null){e.x+=e.vx;e.y+=e.vy;e.vy+=e.k==='dust'?-.02:.35;e.vx*=.94}}G.fx=G.fx.filter(e=>e.t<e.life)}
function drawFx(c,textOnly){
  for(const e of G.fx){const k=1-e.t/e.life;if(textOnly&&e.k!=='text')continue; // [vfx] the 3D renderer draws everything but text
    if(e.k==='dust'){c.fillStyle=`rgba(180,170,200,${.25*k})`;c.beginPath();c.arc(e.x,e.y,e.r*(1.4-k*.4),0,7);c.fill();continue}
    c.save();c.globalCompositeOperation='lighter';
    if(e.k==='spark'){c.strokeStyle=e.col;c.globalAlpha=k;c.lineWidth=2.4;c.beginPath();c.moveTo(e.x,e.y);c.lineTo(e.x-e.vx*2.2,e.y-e.vy*2.2);c.stroke()}
    else if(e.k==='ring'){c.strokeStyle=e.col;c.globalAlpha=k;c.lineWidth=6*k+1;c.beginPath();c.arc(e.x,e.y,e.r*(1-k*.85),0,7);c.stroke()}
    else if(e.k==='star'){c.fillStyle='#fff';c.globalAlpha=k;c.translate(e.x,e.y);c.rotate(e.t*.2);c.beginPath();for(let i=0;i<8;i++){const a=i/8*Math.PI*2,r=i%2?e.r*.18*k:e.r*k;c.lineTo(Math.cos(a)*r,Math.sin(a)*r)}c.fill();glowDot(c,[0,0],e.r*.7*k,e.col)}
    else if(e.k==='slash'){c.strokeStyle=e.col;c.globalAlpha=k;c.lineWidth=10*k+2;c.shadowColor=e.col;c.shadowBlur=20;c.beginPath();c.moveTo(e.x-Math.cos(e.a)*e.r,e.y-Math.sin(e.a)*e.r);c.lineTo(e.x+Math.cos(e.a)*e.r,e.y+Math.sin(e.a)*e.r);c.stroke();c.strokeStyle='#fff';c.lineWidth=2;c.stroke()}
    else if(e.k==='shock'){c.strokeStyle=e.col;c.globalAlpha=k;c.lineWidth=14*k;c.beginPath();c.ellipse(e.x,e.y,e.r*(1.2-k),e.r*.22*(1.2-k),0,0,7);c.stroke()}
    else if(e.k==='blast'){glowDot(c,[e.x,e.y],e.r*(1.3-k*.5),e.col,k);glowDot(c,[e.x,e.y],e.r*.4,'#fff',k)}
    else if(e.k==='text'){c.globalCompositeOperation='source-over';c.globalAlpha=Math.min(1,k*2);c.font=fnt(700,e.size||34);c.textAlign='center';c.lineWidth=5;c.strokeStyle='#000';c.strokeText(e.s,e.x,e.y-e.t*.6);c.fillStyle=e.col;c.fillText(e.s,e.x,e.y-e.t*.6)}
    c.restore()}
}

// ---------------------------------------------------------------- projectiles
function spawnProj(f,kind){const before=G.proj.length;spawnProj0(f,kind);if(f.move&&f.move.ex)for(const p of G.proj.slice(before)){p.dmg=Math.round(p.dmg*1.35);p.ex=1;p.vx*=1.15}}
function spawnProj0(f,kind){
  const o=f===G.F[0]?G.F[1]:G.F[0],s=f.def.scale,hx=f.x+f.face*60*s,hy=f.y-150*s;
  if(kind==='hook')G.proj.push({kind,o:f,x:hx,y:hy,vx:f.face*22,vy:0,life:22,w:28,h:20,dmg:44,back:false});
  if(kind==='shuriken')for(const vy of [-2.2,0,2.2])G.proj.push({kind,o:f,x:hx,y:hy+vy*6,vx:f.face*17,vy,life:60,w:22,h:22,dmg:30,spin:0});
  if(kind==='wave')G.proj.push({kind,o:f,x:f.x+f.face*50,y:f.y-28,vx:f.face*13,vy:0,life:54,w:60,h:50,dmg:58,low:1,spin:0});
  if(kind==='gust')G.proj.push({kind,o:f,x:hx,y:f.y-125,vx:f.face*12,vy:0,life:52,w:70,h:150,dmg:46,spin:0});
  if(kind==='well')G.proj.push({kind,o:f,x:hx+f.face*20,y:f.y-120,vx:f.face*5.5,vy:0,life:110,w:60,h:60,dmg:16,tick:0});
  if(kind==='prop'){const big=G.prop.kind;G.proj.push({kind,o:f,x:f.x+f.face*30,y:f.y-200*s,vx:f.face*15,vy:-4,life:80,w:56,h:56,dmg:120,spin:0,img:big})}
  sfx.whoosh();
}
function updProj(){
  for(const p of G.proj){
    const o=p.o===G.F[0]?G.F[1]:G.F[0];p.life--;
    if(p.kind==='hook'){if(p.back){const dx=p.o.x+p.o.face*40-p.x;p.x+=Math.sign(dx)*28;if(Math.abs(dx)<30)p.life=0}else{p.x+=p.vx;if(p.life<=0){p.back=true;p.life=40}}}
    else if(p.kind==='well'){p.x+=p.vx;p.vx*=.97;const d=p.x-o.x;if(Math.abs(d)<260&&o.st!=='down'&&o.st!=='super'&&!G.sup)o.x+=Math.sign(d)*1.05;p.tick++;
      if(p.tick%20===0&&hitTest(p,o)){applyHit(p.o,o,{dmg:Math.round(12*(p.ex?1.35:1)),stun:16,kb:[0,0],fx:'grav'},p.x,p.y)}
      if(p.life===1&&hitTest(Object.assign({},p,{w:140,h:140}),o))applyHit(p.o,o,{dmg:40,stun:26,kb:[8,-8],fx:'grav',knock:1},p.x,p.y);
      if(p.life===1)burst(p.x,p.y,'#c77dff',true)}
    else{p.x+=p.vx;p.y+=p.vy;if(p.kind==='prop'){p.vy+=.25;p.spin+=.25;if(p.y>GROUND-20){p.life=0;burst(p.x,GROUND-30,'#ff9a3d',true);sfx.boom();G.shake=14;dust(p.x,GROUND,14)}}else p.spin=(p.spin||0)+.5}
    if(p.kind!=='well'&&!p.back&&p.life>0&&hitTest(p,o)){
      if(p.kind==='hook'){if(applyHit(p.o,o,{dmg:p.dmg,stun:34,kb:[0,0],fx:'punch'},p.x,p.y)){o.pull={to:p.o,t:14}}p.back=true;p.life=40}
      else{applyHit(p.o,o,{low:p.low,dmg:p.dmg,stun:p.kind==='prop'?30:p.kind==='gust'?24:p.kind==='wave'?22:16,kb:p.kind==='prop'?[12,-10]:p.kind==='gust'?[16,-5]:[4,0],fx:p.kind==='prop'?'boom':p.kind==='gust'?'punch':'slash',knock:p.kind==='prop'},p.x,p.y);if(p.kind==='prop'){burst(p.x,p.y,'#ff9a3d',true);sfx.boom();G.shake=16}p.life=0}}
  }
  // projectiles cancel each other
  for(const a of G.proj)for(const b of G.proj)if(a!==b&&a.o!==b.o&&a.life>0&&b.life>0&&a.kind!=='well'&&b.kind!=='well'&&Math.abs(a.x-b.x)<30&&Math.abs(a.y-b.y)<40){a.life=b.life=0;burst((a.x+b.x)/2,(a.y+b.y)/2,'#fff',false)}
  G.proj=G.proj.filter(p=>p.life>0);
}
function drawProj(c){
  for(const p of G.proj){
    c.save();
    if(p.kind==='hook'){const h=[p.o.x+p.o.face*55*p.o.def.scale,p.o.y-150*p.o.def.scale];c.strokeStyle='#cfd8e3';c.lineWidth=2;c.beginPath();c.moveTo(h[0],h[1]);c.lineTo(p.x,p.y);c.stroke();
      c.translate(p.x,p.y);c.fillStyle='#d9e2ee';c.beginPath();c.moveTo(12*Math.sign(p.vx||1),0);c.lineTo(-6,-9);c.lineTo(-2,0);c.lineTo(-6,9);c.closePath();c.fill();glowDot(c,[0,0],18,'#3ff0e0',.6)}
    else if(p.kind==='shuriken'){c.translate(p.x,p.y);c.rotate(p.spin);c.fillStyle='#e6e9f2';c.beginPath();for(let i=0;i<8;i++){const a=i/8*Math.PI*2,r=i%2?4:13;c.lineTo(Math.cos(a)*r,Math.sin(a)*r)}c.fill();glowDot(c,[0,0],22,'#ffb347',.7)}
    else if(p.kind==='well'){c.translate(p.x,p.y);c.globalCompositeOperation='lighter';for(let i=0;i<3;i++){c.strokeStyle=`rgba(199,125,255,${.5-i*.12})`;c.lineWidth=4;c.beginPath();c.ellipse(0,0,46+i*14,14+i*5,G.tick*.05+i,0,7);c.stroke()}
      c.globalCompositeOperation='source-over';c.fillStyle='#0a0412';c.beginPath();c.arc(0,0,22,0,7);c.fill();c.strokeStyle='#e9c2ff';c.lineWidth=2;c.stroke();glowDot(c,[0,0],70,'#c77dff',.5)}
    else if(p.kind==='wave'){c.translate(p.x,p.y);c.globalCompositeOperation='lighter';const d=Math.sign(p.vx||1);
      for(let i=0;i<4;i++){c.strokeStyle=`rgba(255,216,106,${.7-i*.15})`;c.lineWidth=5-i;c.beginPath();c.arc(-d*i*16,6,26+i*10,d>0?-1.2:Math.PI-.6+0,d>0?.6:Math.PI+1.2);c.stroke()}glowDot(c,[0,0],40,'#ffd86a',.6)}
    else if(p.kind==='gust'){c.translate(p.x,p.y);c.globalCompositeOperation='lighter';const d=Math.sign(p.vx||1);
      for(let i=0;i<6;i++){const a=G.tick*.4+i;c.strokeStyle=i%2?'rgba(255,255,255,.55)':'rgba(255,178,31,.6)';c.lineWidth=3;c.beginPath();c.ellipse(-d*i*8,(i-2.5)*20,26+i*3,9,0,a,a+4);c.stroke()}
      for(let i=0;i<4;i++){c.fillStyle=['#ff3d6e','#3ff0e0','#ffd400','#a06bff'][i];c.fillRect(Math.sin(G.tick*.3+i*2)*30,Math.cos(G.tick*.25+i)*50,6,6)}}
    else if(p.kind==='prop'){c.translate(p.x,p.y);c.rotate(p.spin);if(p.img==='tank'){c.fillStyle='#2a1d36';c.fillRect(-24,-32,48,64);c.fillStyle='#ff3d6e';c.fillRect(-24,-6,48,8)}else{c.fillStyle='#1e2638';c.fillRect(-20,-36,40,72);glowDot(c,[0,0],40,'#ff9a3d',.8)}}
    c.restore()}
}

// ---------------------------------------------------------------- hits
function hurt(f){const s=f.def.scale*1.14*(f.beast?1.4:1);const hgt=f.st==='crouch'||f.st==='cblock'||(f.move&&f.move.crouch)?135*s:205*s;return {x:f.x-30*s,y:f.y-hgt,w:60*s,h:hgt}}
function hitTest(p,o){if(o.inv>0||o.st==='down'||o.st==='rise')return false;const h=hurt(o);return p.x+p.w/2>h.x&&p.x-p.w/2<h.x+h.w&&p.y+p.h/2>h.y&&p.y-p.h/2<h.y+h.h}
function boxHit(f,m,o){
  if(!m.box||o.inv>0||o.st==='down'||o.st==='rise')return null;
  const s=f.def.scale*1.14*(f.beast?1.4:1),[bx,by,bw,bh]=m.box;
  const x=f.face>0?f.x+bx*s:f.x-(bx+bw)*s,y=f.y-by*s,w=bw*s,h=bh*s,r=hurt(o);
  if(x<r.x+r.w&&x+w>r.x&&y<r.y+r.h&&y+h>r.y)return [lerp(Math.max(x,r.x),Math.min(x+w,r.x+r.w),.5),lerp(Math.max(y,r.y),Math.min(y+h,r.y+r.h),.5)];
  return null;
}
function guarding(o,a,m){
  if(!o.grounded||!['idle','walk','crouch','block','cblock'].includes(o.st))return false;
  if(o.st==='block'||o.st==='cblock'){} 
  const back=a.x>o.x?o.inp.left:o.inp.right;if(!back)return false;
  if(m&&m.low&&!o.inp.down)return false;if(m&&m.over&&o.inp.down)return false;return true;
}
// [throws] paired throws and slams: the attacker carries the victim along a scripted path (dx in front of the
// attacker, dy = height of the victim's feet, rot = body roll in the attacker's frame, negative = back over the top);
// damage lands on the impacts. Every hero has their own.
const H2=Math.PI/2,ez=u=>u*u*(3-2*u);
const THROWS={
  warden:{name:'SUPLEX',n:32,hits:[32],end:-1,path:u=>{if(u<.25){const v=u/.25;return{dx:70-10*v,dy:40*ez(v),rot:-.3*v}}const v=(u-.25)/.75,a=Math.PI*ez(v);return{dx:60*Math.cos(a)-25*v,dy:40*(1-v)+175*Math.sin(a),rot:-.3-1.6*ez(v)}}},
  graven:{name:'POWER SLAM',n:38,hits:[38],big:1,path:u=>{if(u<.42){const v=ez(u/.42);return{dx:60,dy:205*v,rot:-H2*v}}if(u<.66)return{dx:60,dy:205+6*Math.sin((u-.42)*40),rot:-H2};const v=(u-.66)/.34;return{dx:60+35*v,dy:211*(1-v*v),rot:-H2-.15*v}}},
  kitsune:{name:'HIP TOSS',n:22,hits:[22],path:u=>{const a=Math.PI*ez(u);return{dx:58+62*(1-Math.cos(a))/2,dy:115*Math.sin(a),rot:1.75*ez(u)}}},
  flux:{name:'GIANT SWING',n:46,hits:[46],kb:[17,-12],path:u=>{const th=3*Math.PI*ez(u),w=Math.min(1,u*6);return{dx:100*Math.cos(th),dy:15+60*w,rot:-H2*w}},fx:(f,o,t)=>{if(t%6===0)fx({k:'ring',x:f.x,y:f.y-80,col:f.def.c.glow,life:10,r:130})}},
  volt:{name:'SHOCK SLAM',n:34,hits:[18,34],path:u=>{if(u<.3){const v=ez(u/.3);return{dx:65,dy:85*v,rot:0}}if(u<.7)return{dx:65+3*Math.sin(u*90),dy:85,rot:0};const v=(u-.7)/.3;return{dx:65+25*v,dy:85*(1-v*v),rot:-1.7*ez(v)}},fx:(f,o,t)=>{if(t>8&&t<26&&t%3===0){sparks(o.x,o.y-120,'#9ff0ff',6,5);G.shake=Math.max(G.shake,3)}}},
  aerion:{name:'SKY SPIKE',n:30,hits:[30],big:1,path:u=>{const dy=u<.55?235*Math.sin(u/.55*H2):235*(1-Math.pow((u-.55)/.45,2));return{dx:60+25*u,dy,rot:-(H2+2*Math.PI)*ez(u)}}},
  flailo:{name:'WHIP SLAM',n:48,hits:[16,32,48],path:(u,t)=>{const k=Math.min(2,Math.floor(t/16)),a=Math.PI*ez((t-16*k)/16),sg=k%2?-1:1,from=k%2?-1:1;return{dx:95*from*Math.cos(a),dy:150*Math.sin(a),rot:1.7*Math.cos(a)*sg*(k===0?Math.min(1,t/5):1)}}},
};
function startThrow(f,o,m){
  const S=THROWS[f.id];f.thr={o,t:0,S,m,share:1/S.hits.length};o.st='held';o.t=0;o.vx=o.vy=0;o.move=null;o.combo=0;o.heldRot=0;
  text(f.x,f.y-270,S.name,'#fff');fx({k:'ring',x:o.x,y:o.y-120,col:'#fff',life:14,r:120});sfx.whoosh();return true}
function stepThrow(f){
  const T=f.thr,o=T.o,S=T.S;
  if(f.st!=='attack'||o.st!=='held'){if(o.st==='held'){o.st='air';o.grounded=false;o.vy=-4;o.heldRot=0}f.thr=null;return}
  T.t++;const p=S.path(Math.min(1,T.t/S.n),T.t);
  o.x=clamp(f.x+f.face*p.dx,70,STAGE_W-70);o.y=GROUND-Math.max(0,p.dy);o.grounded=p.dy<=0;o.vx=o.vy=0;o.heldRot=p.rot*f.face;o.face=-f.face;
  if(S.fx)S.fx(f,o,T.t);
  if(S.hits.includes(T.t)){
    const last=T.t>=S.n;dust(o.x,GROUND,last?18:10);G.shake=Math.max(G.shake,S.big&&last?20:last?14:8);
    if(S.big&&last){fx({k:'shock',x:o.x,y:GROUND,r:300,col:f.def.c.glow,life:22});sfx.boom()}
    o.st='hit';o.grounded=true;const mv=Object.assign({},T.m,{dmg:Math.round(T.m.dmg*T.share*(S.big?1.15:1)),unblock:1,knock:last?1:0,kb:last?(S.kb||[2,-3]):[0,0],stun:40});
    applyHit(f,o,mv,o.x,GROUND-60);o.heldRot=0;
    if(!last){o.st='held';o.vx=o.vy=0;o.grounded=true;return}
    if(S.end===-1||(o.x-f.x)*f.face<0)f.face=-f.face; // victim landed behind: turn to face them
    f.thr=null;f.mf=f.move.s+f.move.a;}  // continue with the move's recovery
}
function applyHit(a,o,m,x,y){
  if(o.st==='dash'&&o.inv>0)return false;
  if(guarding(o,a,m)&&!m.unblock){
    o.st=o.inp.down?'cblock':'block';o.t=0;o.stun=Math.round((m.stun||16)*.7);o.vx=(o.x<a.x?-1:1)*(m.kb?Math.abs(m.kb[0])*.6+2:3);
    const chip=Math.round((m.dmg||0)*.12);o.hp=Math.max(1,o.hp-chip);a.meter=Math.min(100,a.meter+3);o.meter=Math.min(100,o.meter+4);
    fx({k:'ring',x,y,col:'#9fd7ff',life:12,r:70});sparks(x,y,'#9fd7ff',8,6);sfx.block();a.hs=o.hs=5;return false}
  o.combo=(o.combo||0)+1;const scale=Math.max(.45,1-(o.combo-1)*.09);const dmg=Math.round((m.dmg||0)*scale);
  o.hp=Math.max(0,o.hp-dmg);o.flashT=6;if(dmg>0)text(x+rnd(-20,20),y-30,String(dmg),dmg>=80?'#ffd23f':'#ffffff',dmg>=80?36:26);
  a.meter=Math.min(100,a.meter+dmg*.11);o.meter=Math.min(100,o.meter+dmg*.06);
  const dir=o.x<a.x?-1:1,kb=m.kb||[3,0];
  if(m.launch||m.knock||kb[1]<-6||o.hp<=0||!o.grounded){o.st='air';o.grounded=false;o.vx=dir*Math.max(2,kb[0]*.55);o.vy=Math.min(kb[1],m.launch?-15:-7);o.knock=true}
  else{o.st='hit';o.t=0;o.stun=m.stun||16;o.vx=dir*kb[0]*.8}
  o.move=null;{const hy=m.box?m.box[1]:180;o.hitPose=(hy<150||m.k==='low'||m.k==='sweep')?'hit2':hy>=210?'hit':(Math.random()<.5?'hit':'hit2')} // body blows fold, head shots snap back
  const big=dmg>=70||m.fx==='boom';const col=a.def.c.glow;
  burst(x,y,m.fx==='kick'||m.fx==='punch'?(big?'#ffd28a':'#fff2b0'):col,big);
  if(m.fx==='slash'||a.id==='kitsune')fx({k:'slash',x,y,a:rnd(-1,1),r:70,col:'#ffb347',life:12});
  a.hs=o.hs=big?10:7;G.shake=Math.max(G.shake,big?11:5);sfx.hit(big);
  if(o.combo>=2)G.comboShow={i:a.i,n:o.combo,t:70};
  return true;
}

// ---------------------------------------------------------------- moves & fighter logic
function startMove(f,key,m){clearBuf(f);f.st='attack';f.t=0;f.move=Object.assign({key},m);f.mf=0;f.hitDone=false;f.chain=false;if(m.dash)f.vx=f.face*m.dash;f.rockArm=!!m.rock;if(m.fly)sfx.whoosh()}
function special(f,two,ex){const m=Object.assign({},(two?SPECIALS2:SPECIALS)[f.id]);
  if(ex){m.ex=1;m.dmg=Math.round((m.dmg||0)*1.35);m.r=Math.max(8,m.r-4);if(m.stun)m.stun+=6;f.meter=Math.max(0,f.meter-33);
    fx({k:'ring',x:f.x,y:f.y-130,col:f.def.c.glow,life:16,r:110});text(f.x,f.y-260*f.def.scale,'EX','#ffd23f');sfx.super()}
  return m}
const canEX=f=>f.meter>=33&&f.meter<100;
function updFighter(f,o){
  const inp=f.inp;
  if(f.hs>0){f.hs--;return}
  if(f.flashT>0)f.flashT--;if(f.inv>0)f.inv--;
  f.t++;
  const fwd=o.x>f.x?1:-1,toward=fwd>0?inp.right:inp.left,away=fwd>0?inp.left:inp.right;
  if(f.pull){const d=f.pull.to.x+f.pull.to.face*90-f.x;f.x+=clamp(d,-14,14);if(--f.pull.t<=0||Math.abs(d)<10)f.pull=null}
  const free=['idle','walk','crouch','block','cblock'].includes(f.st);
  if(f.st==='super'||f.st==='cine')return;
  if(f.st==='intro'||f.st==='win'||f.st==='lose'){if(f.st==='lose'){}f.vx*=.8;f.thr=null;if(f.st!=='lose')f.heldRot=0;return}
  if(f.thr){stepThrow(f);return}
  if(f.st==='held')return;
  // air physics
  if(!f.grounded){f.vy+=f.st==='air'?.75:.85;f.y+=f.vy;f.x+=f.vx;
    if(f.move&&f.move.fly&&f.mf>=f.move.s&&f.mf<f.move.s+f.move.a){f.vy=0;f.y-=0}
    if(f.y>=GROUND){f.y=GROUND;f.vy=0;f.grounded=true;
      if(f.st==='air'){f.st='down';f.t=0;f.vx*=.3;f.bounced=false;G.shake=Math.max(G.shake,6);dust(f.x,GROUND,12);sfx.hit(true);f.knock=false}
      else if(f.st==='attack'&&f.move&&f.move.air&&f.move.air!==2){f.st='idle';f.move=null;f.t=0;dust(f.x,GROUND,4)}
      else if(f.st==='jump'){f.st='idle';f.t=0;dust(f.x,GROUND,4)}}
  }else{f.x+=f.vx;f.vx*=f.st==='walk'?0:.82}
  const intoWall=(f.x<=72&&f.vx<0)||(f.x>=STAGE_W-72&&f.vx>0),nearWall=(f.x<=120&&f.vx<0)||(f.x>=STAGE_W-120&&f.vx>0);
  if(!f.bounced&&((intoWall&&f.st==='air'&&Math.abs(f.vx)>4.5)||(nearWall&&f.st==='hit'&&Math.abs(f.vx)>6.5))){f.bounced=true;f.st='air';f.grounded=false;f.vx=-f.vx*.7;f.vy=Math.min(f.vy,-9);G.shake=Math.max(G.shake,12);
    burst(f.x,f.y-110,'#ffffff',true);dust(f.x,f.y-60,10);sfx.hit(true);text(f.x+(f.x<STAGE_W/2?120:-120),f.y-230,'WALL BOUNCE','#9ff0ff')}
  f.x=clamp(f.x,70,STAGE_W-70);
  if(f.st==='hit'||f.st==='block'||f.st==='cblock'&&f.stun>0){if(--f.stun<=0){f.st=f.st==='cblock'?'crouch':'idle';f.t=0;if(f.st==='idle')f.combo=0}return}
  if(f.st==='down'){f.combo=0;if(f.t>42&&f.hp>0){f.st='rise';f.t=0;f.inv=20}return}
  if(f.st==='rise'){if(f.t>18){f.st='idle';f.t=0}return}
  if(f.st==='air'){return}
  if(f.st==='attack'){const m=f.move;f.mf++;
    if(m.fly&&f.mf>=m.s&&f.mf<m.s+m.a){f.vx=f.face*m.fly;if(f.mf===m.s)fx({k:'ring',x:f.x,y:f.y-120,col:f.def.c.glow,life:14,r:90})}
    if(m.fly&&f.mf>=m.s&&f.mf%2===0)f.trail.push({x:f.x,y:f.y,pose:Object.assign({},f.pose),t:12});
    if(m.multi&&f.mf>=m.s&&(f.mf-m.s)%m.multi===0)f.hitDone=false;
    if(m.spin&&f.mf>=m.s&&f.mf<m.s+m.a&&f.mf%4===0)f.face=-f.face;
    if(m.dashv&&f.mf>=m.s&&f.mf<m.s+m.a){f.vx=f.face*m.dashv;if(f.mf%2===0)f.trail.push({x:f.x,y:f.y,pose:Object.assign({},f.pose),t:12,face:f.face})}
    if(m.leap&&f.mf===m.s){f.grounded=false;f.vx=f.face*m.leap[0];f.vy=m.leap[1];sfx.whoosh()}
    if(m.leap&&!f.grounded&&f.mf%2===0)f.trail.push({x:f.x,y:f.y,pose:Object.assign({},f.pose),t:10,face:f.face});
    if(m.teleport&&f.mf===m.s){const side=o.x>f.x?1:-1;dust(f.x,GROUND,10);fx({k:'blast',x:f.x,y:f.y-110,r:90,col:'#ffb347',life:16});
      f.x=clamp(o.x+side*95,70,STAGE_W-70);f.face=-side;fx({k:'blast',x:f.x,y:f.y-110,r:90,col:'#ffb347',life:16});sfx.whoosh()}
    if(m.burst&&f.mf===m.s){fx({k:'ring',x:f.x,y:f.y-120,col:'#9ff0ff',life:18,r:200});fx({k:'blast',x:f.x,y:f.y-120,r:170,col:'#7fe0ff',life:14});G.shake=Math.max(G.shake,6)}
    if(m.shock&&f.mf===m.s){fx({k:'shock',x:f.x,y:GROUND,r:320,col:'#c77dff',life:24});dust(f.x,GROUND,16);G.shake=Math.max(G.shake,12);sfx.boom()}
    if(f.mf===m.s){if(m.proj)spawnProj(f,m.proj);if(m.beam){sfx.beam();G.shake=Math.max(G.shake,4)}if(m.throwProp){if(G.prop&&G.prop.alive){G.prop.alive=false;spawnProj(f,'prop')}}if(!m.proj&&!m.beam&&!m.throwProp)sfx.whoosh()}
    if(f.mf>=m.s&&f.mf<m.s+m.a&&!f.hitDone){const p=(!m.grab||(o.grounded&&o.st!=='air'))?boxHit(f,m,o):null;if(p){f.hitDone=true;
      if(m.td){o.x=clamp(f.x+f.face*80,70,STAGE_W-70);text(f.x,f.y-270,'TAKEDOWN','#fff');dust(o.x,GROUND,12);G.shake=Math.max(G.shake,9)}
      else if(m.grab&&THROWS[f.id]&&o.hp>0){f.hitLanded=startThrow(f,o,m)}
      else if(m.grab){o.x=clamp(f.x-f.face*70,70,STAGE_W-70);f.face=-f.face;text(f.x,f.y-270,'THROW','#fff');fx({k:'ring',x:o.x,y:o.y-120,col:'#fff',life:14,r:120})}
      if(!f.thr)f.hitLanded=applyHit(f,o,m,p[0],p[1])}}
    if(m.td&&f.hitLanded&&(f.mf===m.s+m.a+11||f.mf===m.s+m.a+17)){const gx=f.x+f.face*80;sparks(gx,GROUND-26,'#ffffff',8,6);G.shake=Math.max(G.shake,5);sfx.hit(false)} // ground strikes on top
    // cancels on hit
    if(f.hitDone&&f.hitLanded&&f.mf>=m.s+1){const want=inp.specialP?'SP':inp.superP&&canEX(f)?'EX':inp.superP?'SU':inp.heavyP?(inp.down?'SW':toward?'HF':away?'HB':'H'):inp.lightP?(m.key==='L1'?'L2':m.key==='L2'?(toward?'TL':'L3'):null):null;
      if(want==='EX'&&m.next&&m.next.includes('SP')){startMove(f,'SP',special(f,inp.down,true));return}
      if(want&&m.next&&m.next.includes(want)){if(want==='SU'){if(f.meter>=100)return startSuper(f,o)}else if(want==='SP'){startMove(f,'SP',special(f,inp.down));return}else{startMove(f,want,mv(f,want));return}}}
    if(f.mf>=m.s+m.a+m.r){f.rockArm=false;f.move=null;f.st=f.grounded?'idle':'jump';f.t=0;if(f.grounded){f.vx=0}}
    return}
  if(f.st==='jump'){ // air control and air attacks
    if(inp.lightP){startMove(f,'JL',MOVES.JL);return}if(inp.heavyP){startMove(f,'JH',MOVES.JH);return}
    if(inp.specialP&&f.id==='aerion'&&!inp.down){startMove(f,'SP',special(f));return}
    return}
  if(f.st==='dash'){const back=f.dashDir<0;f.vx=f.face*f.dashDir*(back?10:13)*(1-f.t/(back?16:14));if(f.t%3===0)f.trail.push({x:f.x,y:f.y,pose:Object.assign({},f.pose),t:9,face:f.face});
    if(f.t>=(back?16:14)){f.st='idle';f.t=0;f.vx=0}return}
  if(!free)return;
  f.face=fwd;
  // double-tap toward / away = dash / backdash (the back one dodges for a moment)
  const tw=toward&&!f.prevToward,aw=away&&!f.prevAway;f.prevToward=toward;f.prevAway=away;
  if(tw){if(G.tick-(f.tapT||-99)<14&&f.tapDir===1){f.st='dash';f.t=0;f.dashDir=1;dust(f.x,GROUND,6);sfx.whoosh();f.tapT=-99;return}f.tapT=G.tick;f.tapDir=1}
  if(aw){if(G.tick-(f.tapT||-99)<14&&f.tapDir===-1){f.st='dash';f.t=0;f.dashDir=-1;f.inv=8;dust(f.x,GROUND,6);sfx.whoosh();f.tapT=-99;return}f.tapT=G.tick;f.tapDir=-1}
  if(inp.superP&&f.meter>=100){startSuper(f,o);return}
  if(inp.superP&&canEX(f)){startMove(f,'SP',special(f,inp.down,true));return}
  if(inp.specialP){startMove(f,'SP',special(f,inp.down));return}
  const near=Math.abs(o.x-f.x)<120*f.def.scale&&o.grounded&&!['down','rise','air'].includes(o.st);
  if(inp.interactP&&near){const td=inp.down&&HERO_MV[f.id]&&HERO_MV[f.id].GD;startMove(f,'GR',td?HERO_MV[f.id].GD:MOVES.GR);return} // grab = signature throw; down+grab = takedown
  if(inp.interactP&&G.prop&&G.prop.alive&&Math.abs(G.prop.x-f.x)<110){startMove(f,'TH',MOVES.TH);return}
  if(inp.heavyP){const k=inp.down?'SW':toward?'HF':away?'HB':'H';startMove(f,k,mv(f,k));return}
  if(inp.lightP){const k=inp.down?'LL':toward?'TL':'L1';startMove(f,k,mv(f,k));return}
  if(inp.up){f.st='jump';f.t=0;f.grounded=false;f.vy=-f.def.jump;f.vx=(toward?1:away?-1:0)*fwd*f.def.speed*1.25;dust(f.x,GROUND,5);sfx.whoosh();return}
  if(inp.down){f.st=away?'cblock':'crouch';if(f.st==='cblock')f.st='crouch';f.vx=0;return}
  if(toward){f.st='walk';f.x+=fwd*f.def.speed;return}
  if(away){f.st='walk';f.x-=fwd*f.def.speed*.8;return}
  f.st='idle';
}
function separate(a,b){
  {const d=b.x-a.x,MX=W/1.05-260;if(Math.abs(d)>MX){const e=(Math.abs(d)-MX)/2*Math.sign(d);a.x+=e;b.x-=e}}
  if(a.st==='down'||b.st==='down'||G.sup)return;
  if([a,b].some(f=>f.move&&f.move.through&&f.mf>=f.move.s&&f.mf<f.move.s+f.move.a)||[a,b].some(f=>f.st==='dash'&&f.dashDir<0))return;const s=(a.def.scale+b.def.scale)/2,min=58*s,d=b.x-a.x;
  if(Math.abs(d)<min&&Math.abs(a.y-b.y)<160){const push=(min-Math.abs(d))/2*Math.sign(d||1);a.x-=push;b.x+=push;
    if(a.x<70){b.x+=70-a.x;a.x=70}if(b.x>STAGE_W-70){a.x-=b.x-(STAGE_W-70);b.x=STAGE_W-70}if(b.x<70){a.x+=70-b.x;b.x=70}if(a.x>STAGE_W-70){b.x-=a.x-(STAGE_W-70);a.x=STAGE_W-70}}
}

// pose for the current frame
function poseOf(f){
  const t=G.tick;let p;
  switch(f.st){
    case 'idle':p=mix(POSE.idle,POSE.breath,(Math.sin(t*.08+f.i)+1)/2);break;
    case 'walk':{const ph=t*.2*(f.def.speed||4)/4.4;p=mix(POSE.walkA,POSE.walkB,(Math.sin(ph)+1)/2);p.lift+=Math.abs(Math.cos(ph))*3;p.tl+=Math.sin(ph*2)*1.5;break}
    case 'crouch':p=POSE.crouch;break;
    case 'block':p=POSE.block;break;case 'cblock':p=POSE.cblock;break;
    case 'jump':p=mix(POSE.jump,POSE.idle,clamp((f.vy+4)/20,0,.5));break;
    case 'hit':{const u=clamp(f.t/18,0,1);p=mix(POSE.idle,POSE[f.hitPose||'hit'],f.t<3?1.25:1-u*.4);if(f.t<3)f.snap=true;break}
    case 'air':p=mix(POSE.hit,POSE.fall,clamp(f.t/14,0,1));break;
    case 'held':p=mix(POSE.hit,POSE.fall,.8);break;
    case 'down':p=POSE.down;break;case 'rise':p=mix(POSE.down,POSE.rise,ease(clamp(f.t/18,0,1)));break;
    case 'win':p=mix(POSE.idle,POSE.win,clamp(f.t/20,0,1));break;case 'lose':p=POSE.down;break;
    case 'intro':p=mix(POSE.intro,POSE.idle,clamp(f.t/50,0,1));break;
    case 'dash':p=f.dashDir>0?mix(POSE.walkA,POSE.jab,.35):mix(POSE.hit,POSE.walkB,.5);break;
    case 'attack':{const m=f.move,w=POSE[m.w],k=POSE[m.k]||POSE[K2D[m.k]]||POSE[m.w],mf=f.mf;
      if(mf<m.s){const u=mf/m.s;p=mix(f.grounded||m.air?(m.air?POSE.jump:POSE.idle):POSE.jump,w,1-(1-u)*(1-u))}
      else if(mf<m.s+m.a){const u=mf-m.s,ov=Math.max(0,1-u/4)*.22;p=mix(w,k,1+ov);f.snap=true}
      else{const u=(mf-m.s-m.a)/m.r;p=mix(k,f.grounded?POSE.idle:POSE.jump,u*u*(3-2*u))}break}
    case 'super':case 'cine':p=f.cpose||POSE.power;break;
    default:p=POSE.idle}
  return p;
}

// ---------------------------------------------------------------- supers (cinematics)
function startSuper(f,o){clearBuf(f);
  f.meter=0;f.st='super';f.move=null;f.vx=0;G.sup={A:f,D:o,ph:'pose',t:0,hit:false,beam:0};f.cpose=POSE.power;
  if(o.st!=='air'&&o.st!=='down'){o.prevSt=o.st}
  sfx.super();G.flash=.6;
}
function supUpd(){
  const S=G.sup,A=S.A,D=S.D,id=A.id;S.t++;
  const fwd=D.x>A.x?1:-1;
  if(S.ph==='pose'){A.cpose=mix(POSE.idle,POSE.power,ease(clamp(S.t/18,0,1)));if(id==='flux')A.beast=clamp(S.t/30,0,1)>.5?1:0;
    if(S.t%3===0)sparks(A.x,A.y-120*A.def.scale,A.def.c.glow,3,6);
    if(S.t>=48){S.ph='go';S.t=0;A.face=fwd}return}
  if(S.ph==='go'){
    // the connecting move: a dash for most, a beam for Voltcase, an orb for Graven
    const dash=()=>{A.cpose=id==='aerion'?POSE.fly:id==='kitsune'?POSE.cross:POSE.jab;A.x+=A.face*22;A.trail.push({x:A.x,y:A.y,pose:Object.assign({},A.cpose),t:10})};
    let reach;
    if(id==='volt'){A.cpose=POSE.cast;S.beam=Math.min(1,S.t/6);reach=900;if(S.t===2)sfx.beam()}
    else if(id==='graven'){A.cpose=POSE.cast;S.orb=(S.orb??A.x+A.face*60)+A.face*20;reach=null}
    else{dash();reach=110}
    const dist=Math.abs(D.x-A.x),inFront=Math.sign(D.x-A.x)===A.face;
    const hitNow=id==='graven'?Math.abs(S.orb-D.x)<70:(inFront&&dist<reach&&Math.abs(D.y-A.y)<220);
    const okTarget=D.st!=='down'&&D.st!=='rise'&&D.inv<=0;
    if(hitNow&&okTarget){
      if(guarding(D,A,{})){applyHit(A,D,{dmg:60,stun:30,kb:[10,0]},D.x,D.y-120);S.ph='end';S.t=0;S.beam=0;return}
      S.ph='cine';S.t=0;D.st='cine';D.move=null;D.vx=D.vy=0;D.cpose=POSE.hit;S.dealt=0;S.baseD={x:D.x,y:D.y};S.baseA={x:A.x,y:A.y};
      D.grounded=true;D.y=GROUND;G.shake=10;burst(D.x,D.y-120,A.def.c.glow,true);sfx.hit(true);return}
    if(S.t>=(id==='volt'?26:id==='graven'?40:24)||A.x<=70||A.x>=STAGE_W-70){S.ph='end';S.t=0;S.beam=0}
    return}
  if(S.ph==='cine'){CINE[id](S,A,D);return}
  if(S.ph==='end'){A.cpose=mix(A.cpose||POSE.idle,POSE.idle,clamp(S.t/20,0,1));if(S.t>=22){A.st='idle';A.beast=0;A.cpose=null;if(D.st==='cine'){D.st='idle'}G.sup=null}}
}
const QUIPS={warden:['Lights out.','I already studied your moves.'],volt:["Systems green. You're not.",'Running the numbers. You lose.'],
  flux:["I've been practising!",'Pick a shape, any shape.'],aerion:["Let's take this to the sky.",'I fly. You fall.'],kitsune:['Nine blades. One of you.','Blink and it is over.'],
  graven:['Kneel. Gravity insists.','Everything falls to me.'],flailo:['EVERYTHING MUST GO!','Wiggle wiggle. Bonk.']};
function drawQuips(c){
  if(!G.quip||G.quip.t>G.quip.life||G.over)return;
  for(const [i,line] of G.quip.lines.entries()){const f=G.F[i];const show=G.quip.t>(i?36:4)&&G.quip.t<(i?100:96);if(!show)continue;
    const x=f.x,y=f.y-300*f.def.scale;c.save();c.font=fnt(600,24);const w=c.measureText(line).width+28;
    c.fillStyle='rgba(255,255,255,.94)';c.beginPath();c.roundRect(x-w/2,y-34,w,42,12);c.fill();c.beginPath();c.moveTo(x-8,y+8);c.lineTo(x+4,y+8);c.lineTo(x-4,y+22);c.fill();
    c.fillStyle='#14101e';c.textAlign='center';c.fillText(line,x,y-4);c.restore()}
}
const WINQ={warden:'Case closed. Go home.',volt:'Prototype tested. Results: you lost.',flux:"Did you see that? I didn't even know I could do that!",
  aerion:'Next time, look up.',kitsune:'You never saw the ninth blade.',graven:'Stay down. It is easier.',flailo:'Thank you for shopping! No refunds!'};
const SUP_DMG=320;
function supHit(S,amt,x,y,col,big){const D=S.D;const take=Math.min(amt,SUP_DMG-S.dealt);if(take<=0)return;S.dealt+=take;D.hp=Math.max(0,D.hp-take);D.flashT=5;burst(x,y,col,big);G.shake=Math.max(G.shake,big?14:6);sfx.hit(big);G.comboShow={i:S.A.i,n:(G.comboShow&&G.comboShow.i===S.A.i&&G.comboShow.t>0?G.comboShow.n:0)+1,t:80};D.cpose=Math.random()<.5?POSE.hit:POSE.hit2}
function supFinish(S,launch){
  const A=S.A,D=S.D;supHit(S,SUP_DMG,D.x,D.y-110,A.def.c.glow,true);
  D.st='air';D.grounded=D.y>=GROUND?false:false;D.vy=launch?-14:-8;D.vx=(D.x<A.x?-1:1)*9;D.knock=true;D.cpose=null;
  G.shake=18;G.flash=.5;S.ph='end';S.t=0;S.beam=0;S.orb=null;
}
const CINE={
  warden(S,A,D){ // strikes from the dark
    const t=S.t,glow=A.def.c.glow;S.dark=Math.min(.85,t/10*.85);
    if(t<112&&t%14===0){const side=(t/14)%2?1:-1;A.x=D.x+side*80;A.face=-side;A.cpose=pick([POSE.jab,POSE.cross,POSE.kick,POSE.hook]);A.trail.push({x:A.x,y:A.y,pose:Object.assign({},A.cpose),t:14});
      fx({k:'slash',x:D.x,y:D.y-rnd(90,170),a:rnd(-1.2,1.2),r:90,col:glow,life:14});supHit(S,30,D.x,D.y-130,glow,false)}
    if(t===118){A.x=D.x-A.face*70;A.cpose=POSE.up;D.y=GROUND-10}
    if(t>118){D.y-=6}
    if(t>=134){S.dark=0;supFinish(S,true)}},
  volt(S,A,D){ // mega-beam, then a missile swarm
    const t=S.t;A.y=GROUND-Math.min(40,t*2);A.grounded=true;A.cpose=t<100?POSE.cast:POSE.power;S.beam=t<100?1:Math.max(0,1-(t-100)/10);
    if(t<100&&t%8===0){D.x+=A.face*4;supHit(S,12,D.x,D.y-130,'#9ff0ff',false)}
    if(t>=100&&t<112&&t%3===0)S.miss=(S.miss||[]).concat([{x:A.x,y:A.y-200,t:0,tx:D.x+rnd(-60,60),ty:D.y-rnd(60,200)}]);
    for(const m of S.miss||[]){m.t++;if(m.t===18){burst(m.tx,m.ty,'#ffb070',true);sfx.boom();supHit(S,22,m.tx,m.ty,'#ffb070',true)}}
    if(t>=140){S.miss=[];A.y=GROUND;supFinish(S,true)}},
  flux(S,A,D){ // crystal titan pummel, then an eruption
    const t=S.t;A.beast=1;
    if(t<24){A.x=lerp(A.x,D.x-A.face*95,.3);A.cpose=POSE.walkA}
    else if(t<114){if((t-24)%18===0){A.cpose=(t/18)%2?POSE.up:POSE.jab;A.rockArm=true;supHit(S,34,D.x,D.y-140,'#9dff4a',true);dust(D.x,GROUND,6)}}
    if(t===120){for(let i=0;i<7;i++)fx({k:'blast',x:D.x+rnd(-60,60),y:GROUND-rnd(0,120),r:rnd(40,90),col:'#9dff4a',life:30});G.shake=16;sfx.boom()}
    if(t>=132){A.rockArm=false;supFinish(S,true)}},
  aerion(S,A,D){ // carry into the sky, then slam
    const t=S.t;
    if(t<16){A.x=lerp(A.x,D.x-A.face*40,.4);A.cpose=POSE.fly}
    else if(t<90){const up=(t-16)*14;A.y=GROUND-up;D.y=GROUND-up-10;A.cpose=t%16<8?POSE.hook:POSE.jab;if(t%16===0)supHit(S,26,D.x,D.y-120,'#ffd86a',false);S.sky=Math.min(1,(t-16)/30)}
    else if(t<120){A.cpose=POSE.power;D.cpose=POSE.fall}
    else if(t<146){const k=(t-120)/26;A.y=lerp(GROUND-1036,GROUND,ease(k));D.y=lerp(GROUND-1046,GROUND,ease(k));A.cpose=POSE.fly;D.cpose=POSE.fall;S.sky=1-k;sparks(D.x,D.y-60,'#ff9a3d',3,5)}
    if(t===146){A.y=D.y=GROUND;for(let i=0;i<3;i++)fx({k:'shock',x:D.x,y:GROUND,r:300+i*120,col:'#ffd86a',life:30+i*6});dust(D.x,GROUND,30);sfx.boom();G.shake=24;G.flash=.7;S.sky=0}
    if(t>=152){supFinish(S,false)}},
  kitsune(S,A,D){ // nine afterimages cut through
    const t=S.t;S.dark=Math.min(.55,t/12*.55);
    if(t<26){A.cpose=POSE.power;A.blade=true}
    if(t>=26&&t<116&&(t-26)%10===0){const k=(t-26)/10,a=k/9*Math.PI*2;const cx=D.x+Math.cos(a)*140,cy=GROUND;A.x=cx;A.face=Math.cos(a)>0?-1:1;A.cpose=POSE.cross;
      A.trail.push({x:A.x,y:cy,pose:Object.assign({},POSE.cross),t:22,face:A.face});fx({k:'slash',x:D.x,y:D.y-rnd(80,180),a:a,r:120,col:'#ffb347',life:14});supHit(S,22,D.x,D.y-130,'#ffb347',false)}
    if(t===122){A.x=D.x-D.face*110;A.face=D.face;A.cpose=POSE.idle;fx({k:'slash',x:D.x,y:D.y-120,a:.8,r:170,col:'#ff7a1a',life:20});fx({k:'slash',x:D.x,y:D.y-120,a:-.8,r:170,col:'#ff7a1a',life:20})}
    if(t>=134){S.dark=0;A.blade=false;supFinish(S,true)}},
  flailo(S,A,D){ // confetti tornado
    const t=S.t,cols=['#ff3d6e','#3ff0e0','#ffd400','#a06bff','#9dff4a','#ffffff'];
    if(t<130){A.face=Math.floor(t/4)%2?1:-1;A.cpose=t%8<4?POSE.power:POSE.win;
      D.x=A.x+Math.sin(t*.25)*90;D.y=GROUND-Math.min(170,t*2.2);D.cpose=t%10<5?POSE.fall:POSE.hit;
      for(let i=0;i<3;i++){const a=rnd(0,Math.PI*2);fx({k:'spark',x:A.x+Math.cos(a)*rnd(40,160),y:GROUND-rnd(20,320),vx:Math.cos(a+1.6)*6,vy:-rnd(1,4),col:pick(cols),life:rnd(18,30)})}
      if(t%12===0)supHit(S,20,D.x,D.y-100,pick(cols),false)}
    if(t===130){fx({k:'blast',x:D.x,y:D.y-100,r:220,col:'#ffb21f',life:26});sparks(D.x,D.y-100,'#ffd400',40,16);sfx.boom();G.flash=.6}
    if(t>=138){supFinish(S,true)}},
  graven(S,A,D){ // pocket black hole
    const t=S.t;A.cpose=POSE.power;S.hole={x:D.x,y:D.y-120,r:Math.min(150,t*4)};D.cpose=POSE.fall;D.y=GROUND-Math.min(60,t);
    if(t%10===0&&t<140)supHit(S,14,D.x,D.y-100,'#c77dff',false);
    if(t===140){fx({k:'blast',x:S.hole.x,y:S.hole.y,r:260,col:'#c77dff',life:26});sfx.boom();G.flash=.9}
    if(t>=146){S.hole=null;D.y=GROUND;supFinish(S,true)}}};
function drawSuperFx(c){
  const S=G.sup;if(!S)return;const A=S.A;
  if(S.beam>0){const s=A.def.scale,hx=A.x+A.face*66*s,hy=A.y-158*s,len=1400,big=S.ph==='cine';
    c.save();c.globalCompositeOperation='lighter';const w=(big?60:30)*S.beam;
    const g=c.createLinearGradient(0,hy-w,0,hy+w);g.addColorStop(0,'rgba(127,224,255,0)');g.addColorStop(.5,'rgba(220,250,255,.95)');g.addColorStop(1,'rgba(127,224,255,0)');
    c.fillStyle=g;c.fillRect(A.face>0?hx:hx-len,hy-w,len,w*2);glowDot(c,[hx,hy],w*2.4,'#7fe0ff');c.restore()}
  if(S.orb!=null&&S.ph==='go'){c.save();c.translate(S.orb,A.y-120);glowDot(c,[0,0],60,'#c77dff');c.fillStyle='#0a0412';c.beginPath();c.arc(0,0,18,0,7);c.fill();c.restore()}
  if(S.hole){const h=S.hole;c.save();c.translate(h.x,h.y);c.globalCompositeOperation='lighter';
    for(let i=0;i<6;i++){c.strokeStyle=`hsla(${275+i*8},90%,${60+i*4}%,${.5-i*.06})`;c.lineWidth=6;c.beginPath();c.ellipse(0,0,h.r*(1+i*.18),h.r*.32*(1+i*.18),G.tick*.06*(i%2?1:-1),0,7);c.stroke()}
    c.globalCompositeOperation='source-over';c.fillStyle='#000';c.beginPath();c.arc(0,0,h.r*.42,0,7);c.fill();c.strokeStyle='#e9c2ff';c.lineWidth=3;c.stroke();c.restore()}
  if(S.miss)for(const m of S.miss){if(m.t>18)continue;const k=m.t/18;const x=lerp(m.x,m.tx,k),y=lerp(m.y,m.ty,k)-Math.sin(k*Math.PI)*160;c.save();c.globalCompositeOperation='lighter';glowDot(c,[x,y],18,'#ffb070');c.strokeStyle='rgba(255,200,150,.6)';c.lineWidth=3;c.beginPath();c.moveTo(m.x,m.y);c.quadraticCurveTo((m.x+x)/2,Math.min(m.y,y)-120,x,y);c.stroke();c.restore()}
}

// ---------------------------------------------------------------- CPU opponent
const DIFF=[{re:24,blk:.22,aa:.15,agg:.35},{re:13,blk:.5,aa:.4,agg:.55},{re:6,blk:.8,aa:.7,agg:.75}];
function aiInput(f,o){
  const d=DIFF[G.mode==='arcade'?G.arcDiff:G.diff],ai=f.ai,i=blankInp(),dist=Math.abs(o.x-f.x),fwd=o.x>f.x?1:-1;
  const set=(k)=>{if(k==='left'||k==='right'||k==='up'||k==='down')i[k]=1;else i[k+'P']=1};
  const toward=fwd>0?'right':'left',away=fwd>0?'left':'right';
  // react to attacks: decide once per opposing move whether to block
  const oAtk=o.st==='attack'&&o.move&&o.mf<o.move.s+o.move.a;
  if(oAtk&&o.move!==ai.seen){ai.seen=o.move;ai.block=Math.random()<d.blk?Math.max(0,d.re-o.mf):-1;ai.low=!!o.move.low}
  if(!oAtk)ai.seen=null;
  const threat=G.proj.some(p=>p.o===o&&Math.abs(p.x-f.x)<320&&Math.sign(p.x-f.x)===-Math.sign(p.vx||fwd)*1*(p.kind==='well'?0:1)*-1);
  if((ai.block>=0&&oAtk&&dist<(o.move.beam?760:260))||(threat&&Math.random()<d.blk)){if(ai.block>0){ai.block--;}else{set(away);if(ai.low)set('down');return i}}
  ai.t++;
  if(ai.hold&&ai.hold.t-->0){for(const k of ai.hold.keys)set(k)}
  if(ai.t<ai.cd)return i;ai.cd=ai.t+d.re+(Math.random()*d.re|0);
  if(f.st==='attack'&&f.hitLanded&&f.move){ // keep combos going
    const m=f.move;if(m.next){if(m.next.includes('SU')&&f.meter>=100&&Math.random()<.8)set('super');else if((m.next.includes('L2')||m.next.includes('L3'))&&Math.random()<.7)set('light');else if(m.next.includes('SP')&&Math.random()<.5)set('special');else if(m.next.includes('H'))set('heavy')}ai.cd=ai.t+3;return i}
  if(o.st==='air'&&dist<260&&f.grounded){set('light');return i}
  if(!o.grounded&&o.st!=='air'&&dist<230&&Math.random()<d.aa){i[toward]=1;set('heavy');return i}
  if(f.meter>=100&&dist<(f.id==='volt'?700:f.id==='graven'?500:300)&&o.grounded&&Math.random()<.45){set('super');return i}
  if(G.prop&&G.prop.alive&&Math.abs(G.prop.x-f.x)<100&&dist>180&&Math.random()<.5){set('interact');return i}
  const ranged={warden:520,volt:720,kitsune:900,graven:600,flailo:560}[f.id];
  if(dist>360){
    if(ranged&&dist<ranged&&Math.random()<.35*d.agg+.1){set('special');return i}
    if(f.id==='aerion'&&Math.random()<.2){set('special');return i}
    if(f.id==='flux'&&dist<520&&Math.random()<.3){i.down=1;set('special');return i}
    ai.hold={keys:[toward],t:d.re+10};if(Math.random()<.15*d.agg){ai.hold={keys:['up',toward],t:4};ai.jumpAtk=true}
    return i}
  if(!f.grounded&&ai.jumpAtk){set('heavy');ai.jumpAtk=false;return i}
  if(dist>190){if(Math.random()<.55){ai.hold={keys:[toward],t:8}}else if(Math.random()<.3*d.agg){ai.hold={keys:['up',toward],t:4};ai.jumpAtk=true}else if(ranged&&Math.random()<.3)set('special');return i}
  if(dist<115&&(o.st==='block'||o.st==='cblock')&&Math.random()<.55*d.agg+.1){set('interact');return i}
  if(canEX(f)&&Math.random()<.18){if(Math.random()<.4)i.down=1;set('super');return i}
  if(Math.random()<.12*d.agg){i.down=1;set('special');return i}
  // close range
  const r=Math.random();
  if(r<.45*d.agg+.15)set('light');
  else if(r<.62){if(Math.random()<.5){i.down=1}set('heavy')}
  else if(r<(f.id==='aerion'?.8:.72)&&(f.id==='flux'||f.id==='aerion'))set('special');
  else if(r<.86){ai.hold={keys:[away],t:12}}
  else{i.down=1;set('light')}
  return i;
}

// ---------------------------------------------------------------- rounds
function newRound(){
  const [a,b]=G.F;for(const f of [a,b]){f.x=f.i?STAGE_W/2+260:STAGE_W/2-260;f.y=GROUND;f.vx=f.vy=0;f.cape=null;f.hp=f.lag=1000;f.st='intro';f.t=0;f.move=null;f.grounded=true;f.combo=0;f.face=f.i?-1:1;f.trail=[];f.beast=0;f.cape=null;f.pull=null;f.inv=0;f.hs=0}
  G.proj=[];G.fx=[];G.sup=null;G.comboShow=null;G.timer=99;G.over=false;G.koT=0;resetProp();G.cam.x=STAGE_W/2;
  G.pre=G.round===1?220:150;G.announce=G.round===1?null:{s:`ROUND ${G.round}`,t:0,life:80};
  G.quip=G.round===1?{t:0,life:102,lines:[pick(QUIPS[a.id]),pick(QUIPS[b.id])]}:null;
}
// Arcade: beat every other hero in turn; the CPU gets tougher as you climb
function arcadeStart(){const others=ROSTER.map((_,i)=>i).filter(i=>i!==G.picks[0]);for(let i=others.length-1;i>0;i--){const j=(Math.random()*(i+1))|0;[others[i],others[j]]=[others[j],others[i]]}
  G.ladder=others;G.ladderI=0;arcadeFight()}
function arcadeFight(){const i=G.ladderI,n=G.ladder.length;G.picks[1]=G.ladder[i];G.arcDiff=i<2?0:i<n-2?1:2;G.stage=i%3;startMatch();
  G.announce={s:i===n-1?'FINAL FIGHT':`FIGHT ${i+1} OF ${n}`,t:0,life:80};G.pre=Math.max(G.pre,170)}
function arcadeEnd(win){const n=G.ladder.length,i=G.ladderI,me=ROSTER[G.picks[0]].name;
  if(win===0&&i===n-1){$('endt').textContent='ARCADE CLEAR';$('endp').textContent=`${me} beat all ${n} challengers. Rounds this fight ${G.wins[0]}–${G.wins[1]}.`;$('again').textContent='PLAY AGAIN';G.arcNext='restart'}
  else if(win===0){$('endt').textContent='STAGE CLEAR';$('endp').textContent=`${me} wins fight ${i+1} of ${n}. Next: ${ROSTER[G.ladder[i+1]].name}.`;$('again').textContent='NEXT FIGHT';G.arcNext='next'}
  else{$('endt').textContent='GAME OVER';$('endp').textContent=`${ROSTER[G.picks[1]].name} stopped you at fight ${i+1} of ${n}.`;$('again').textContent='CONTINUE';G.arcNext='retry'}}
function startMatch(){G.F=[mkFighter(0,G.picks[0]),mkFighter(1,G.picks[1])];G.wins=[0,0];G.round=1;G.screen='fight';show(null);$('pausebtn').hidden=false;newRound();G.vs=G.noVS?0:170;sfx.super();saveHot()}
const ARENA=['HARBOR ROOFTOP','ORBITAL FORGE','NEON HARBOR'];
function roundOver(winner){
  if(G.over)return;G.over=true;G.koT=0;G.slow=80;
  if(winner<0){G.announce={s:'DRAW',t:0,life:120}}
  else{G.wins[winner]++;const ko=G.F[1-winner].hp<=0;G.announce={s:ko?'K.O.':'TIME',t:0,life:70};if(ko)sfx.ko();
    if(G.F[winner].hp>=1000)setTimeout(()=>{if(G.over)G.announce={s:'PERFECT',t:0,life:60}},900)}
  G.roundWinner=winner;
}
function afterRound(){
  const w=G.roundWinner;
  if(w>=0){G.F[w].st='win';G.F[w].t=0;if(G.F[1-w].hp<=0)G.F[1-w].st='lose'}
  if(G.wins[0]>=2||G.wins[1]>=2){const win=G.wins[0]>=2?0:1;const f=G.F[win];$('endq').textContent=`“${WINQ[f.id]}” — ${f.def.name}`;
    if(G.mode==='arcade')arcadeEnd(win);else{
    $('endt').textContent=`${f.def.name} WINS`;$('endp').textContent=(G.mode==='cpu'?(win===0?'You win the match.':'The CPU wins the match.'):`Player ${win+1} wins the match.`)+` Rounds ${G.wins[0]}–${G.wins[1]}.`;
    $('again').textContent='REMATCH';G.arcNext=null}
    setTimeout(()=>{if(G.screen==='fight'){G.screen='end';show('end');$('pausebtn').hidden=true}},1700);return}
  G.round++;setTimeout(()=>{if(G.screen==='fight')newRound()},1600);
}

// ---------------------------------------------------------------- main update
function step(){
  G.tick++;
  const [a,b]=G.F;
  if(G.vs>0){G.vs--;const skip=[K1.light,K1.heavy,'Enter','Space',K2.light].some(k=>pressed.has(k))||touchState._p_light;pressed.clear();for(const k in touchState)if(k.startsWith('_p_'))delete touchState[k];if(skip&&G.vs<150)G.vs=Math.min(G.vs,20);return}
  // inputs
  a.inp=G.pre>0||G.over?blankInp():(G.auto?aiInput(a,b):buffered(a,readInput(K1,null,true)));
  b.inp=G.pre>0||G.over?blankInp():(G.mode!=='2p'?aiInput(b,a):buffered(b,readInput(K2,K2b,false)));
  pressed.clear();for(const k in touchState)if(k.startsWith('_p_'))delete touchState[k];
  if(G.quip&&G.quip.t<=G.quip.life)G.quip.t++;
  if(G.pre>0){G.pre--;if(G.round===1&&G.pre===118)G.announce={s:'ROUND 1',t:0,life:56};if(G.pre===60){G.announce={s:'FIGHT!',t:0,life:60};sfx.super()}if(G.pre===0){a.st=b.st='idle'}}
  if(G.sup){supUpd();for(const f of G.F){if(f!==G.sup?.A&&f!==G.sup?.D)updFighter(f,f===a?b:a)}}
  else{updFighter(a,b);updFighter(b,a);separate(a,b)}
  if(!G.sup)updProj();
  updFx();
  for(const f of G.F){f.lag=f.lag>f.hp?f.lag-Math.max(2,(f.lag-f.hp)*.04)*(f.combo?0:1)-(f.combo?0:0):f.hp;if(!f.combo&&f.lag>f.hp)f.lag=Math.max(f.hp,f.lag-6);
    f.trail.forEach(t=>t.t--);f.trail=f.trail.filter(t=>t.t>0);f.snap=false;{const tp=poseOf(f);f.pose=f.snap||!f.pose||f.st==='super'||f.st==='cine'?tp:mix(f.pose,tp,f.st==='attack'?.6:.38)}
    if(f.st!=='super'&&f.st!=='cine'&&f.st!=='attack'&&f.grounded&&!G.sup&&f.st!=='down'&&f.st!=='air'&&f.st!=='win'&&f.st!=='lose')f.face=(f===a?b:a).x>f.x?1:-1}
  if(G.comboShow&&G.comboShow.t>0)G.comboShow.t--;
  // round end
  if(!G.over&&G.pre<=0&&!G.sup){
    if(a.hp<=0||b.hp<=0)roundOver(a.hp<=0&&b.hp<=0?-1:a.hp<=0?1:0);
    else if(G.tick%60===0&&--G.timer<=0)roundOver(a.hp===b.hp?-1:a.hp>b.hp?0:1)}
  if(G.over){G.koT++;if(G.koT===110)afterRound()}
  if(G.announce){G.announce.t++;if(G.announce.t>G.announce.life)G.announce=null}
  if(G.shake>0)G.shake*=.86;if(G.shake<.3)G.shake=0;if(G.flash>0)G.flash=Math.max(0,G.flash-.04);
  // camera
  const S=G.sup;let tx=(a.x+b.x)/2,tz=clamp(W/(Math.abs(a.x-b.x)+330),1.05,1.85),ty=0;
  const hi=Math.min(a.y,b.y);if(hi<GROUND-260)ty=(hi-(GROUND-260))*.7;
  if(S){const f=S.ph==='pose'?S.A:S.ph==='cine'?S.D:null;if(f){tx=S.ph==='pose'?S.A.x:(S.A.x+S.D.x)/2;tz=S.ph==='pose'?1.7:1.4;if(S.A.id==='aerion'&&S.ph==='cine')ty=Math.min(a.y,b.y)-GROUND+140}}
  if(G.over&&G.koT<60){const l=a.hp<=0?a:b;tx=l.x;tz=1.5}
  const hw=W/2/tz;tx=clamp(tx,hw-240,STAGE_W-hw+240);
  G.cam.x=lerp(G.cam.x,tx,S?.18:.12);G.cam.z=lerp(G.cam.z,tz,.1);G.cam.y=lerp(G.cam.y,ty,S?.2:.12);
}

// ---------------------------------------------------------------- render
const GL=()=>window.PC3D&&window.PC3D.ok;
function render(){
  const c=ctx;c.setTransform(cv.width/W,0,0,cv.height/H,0,0);
  if(GL()&&!(G.vs>0)){c.clearRect(0,0,W,H);window.PC3D.render();grabThumb();if(!G.F.length)return;return render3D(c)}
  if(!G.F.length){drawTitleBg(c);return}
  if(G.vs>0){drawVS(c);return}
  drawBackground(c);
  const S=G.sup;
  if(S&&S.sky){c.fillStyle=`rgba(120,190,255,${.55*S.sky})`;c.fillRect(0,0,W,H);c.save();c.globalCompositeOperation='lighter';c.strokeStyle=`rgba(255,255,255,${.5*S.sky})`;c.lineWidth=2;for(let i=0;i<40;i++){const x=(i*97+G.tick*31)%W,y=(i*53+G.tick*40)%H;c.beginPath();c.moveTo(x,y);c.lineTo(x,y+80);c.stroke()}c.restore()}
  const sx=(Math.random()-.5)*G.shake*2,sy=(Math.random()-.5)*G.shake*2;
  c.save();c.translate(W/2+sx,H*.83+sy);c.scale(G.cam.z,G.cam.z);c.translate(-G.cam.x,-GROUND-G.cam.y);
  drawFloor(c);drawProp(c);
  // shadows
  for(const f of G.F){const h=clamp((GROUND-f.y)/400,0,1);c.fillStyle=`rgba(0,0,0,${.45*(1-h*.7)})`;c.beginPath();c.ellipse(f.x,GROUND+2,60*f.def.scale*(1-h*.5)*(f.beast?1.4:1),11,0,0,7);c.fill()}
  if(S&&S.dark){c.fillStyle=`rgba(0,0,0,${S.dark})`;c.fillRect(G.cam.x-W,-2000,W*2,4000)}
  RIM.on=true;RIM.col=G.stage===1?'#6fb7ff':'#ff4d8d';
  // after-images
  for(const f of G.F)for(const t of f.trail){const ghost={...f,x:t.x,y:t.y,face:t.face||f.face,grounded:true};drawFighter(c,ghost,t.pose,{ghost:f.def.c.glow,alpha:t.t/26})}
  // fighters: the attacker in front
  const order=[...G.F].sort((p,q)=>(p.st==='attack'||p.st==='super'?1:0)-(q.st==='attack'||q.st==='super'?1:0));
  for(const f of order){const sk=drawFighter(c,f,f.pose);trackSwoosh(f,sk);if(f.st==='attack'&&f.move&&f.move.beam&&f.mf>=f.move.s&&f.mf<f.move.s+f.move.a){drawBeam(c,f)}
    if(f.meter>=100&&!G.sup&&f.st!=='down'){glowDot(c,[f.x,f.y-110*f.def.scale],90,f.def.c.glow,.12+Math.sin(G.tick*.15)*.05)}}
  RIM.on=false;
  drawSwoosh(c);drawQuips(c);drawProj(c);drawSuperFx(c);drawFx(c);
  c.restore();
  drawRain(c);
  // vignette + flash
  const vg=c.createRadialGradient(W/2,H/2,H*.35,W/2,H/2,H*.95);vg.addColorStop(0,'rgba(0,0,0,0)');vg.addColorStop(1,'rgba(0,0,0,.55)');c.fillStyle=vg;c.fillRect(0,0,W,H);
  if(G.flash>0){c.fillStyle=`rgba(255,255,255,${G.flash})`;c.fillRect(0,0,W,H)}
  if(S&&S.ph==='pose')drawBanner(c,S);
  drawHUD(c);
}
// the 3D renderer draws arena and fighters; this canvas adds what sits on top
function render3D(c){
  const S=G.sup,V3=!!window.PC3D.vfx; // [vfx] 3D effects replace the overlay's sparks, swooshes, beams, super fx and white flash
  const sx=V3?window.PC3D.shake[0]:(Math.random()-.5)*G.shake*2,sy=V3?window.PC3D.shake[1]:(Math.random()-.5)*G.shake*2;
  c.save();c.translate(W/2+sx,H*.83+sy);c.scale(G.cam.z,G.cam.z);c.translate(-G.cam.x,-GROUND-G.cam.y);
  for(const f of G.F){const sk=skel(f,f.pose);trackSwoosh(f,sk);if(!V3&&f.st==='attack'&&f.move&&f.move.beam&&f.mf>=f.move.s&&f.mf<f.move.s+f.move.a)drawBeam(c,f)}
  drawProp(c,true);if(!V3)drawSwoosh(c);drawQuips(c);drawProj(c);if(!V3)drawSuperFx(c);drawFx(c,V3);
  c.restore();
  const vg=c.createRadialGradient(W/2,H/2,H*.45,W/2,H/2,H*.95);vg.addColorStop(0,'rgba(0,0,0,0)');vg.addColorStop(1,'rgba(0,0,0,.45)');c.fillStyle=vg;c.fillRect(0,0,W,H);
  if(G.flash>0&&!V3){c.fillStyle=`rgba(255,255,255,${G.flash})`;c.fillRect(0,0,W,H)}
  if(S&&S.ph==='pose')drawBanner(c,S);
  drawHUD(c);
}
function trackSwoosh(f,sk){
  const m=f.move,live=f.st==='attack'&&m&&f.mf>=m.s-2&&f.mf<m.s+m.a+2&&!m.proj&&!m.beam&&!m.teleport&&!m.throwProp;
  f.sw=f.sw||[];f.sw.forEach(q=>q.t--);f.sw=f.sw.filter(q=>q.t>0);if(!live)return;
  const ends=[sk.h1,sk.h2,sk.f1],cur=ends.map(e=>[f.x+e[0],f.y+e[1]]);
  let k=0;if(f.swPrev){let best=-1;cur.forEach((e,i)=>{const d=Math.hypot(e[0]-f.swPrev[i][0],e[1]-f.swPrev[i][1]);if(d>best){best=d;k=i}})}
  f.swPrev=cur;f.sw.push({x:cur[k][0],y:cur[k][1],t:9});
}
function drawSwoosh(c){
  for(const f of G.F){const q=f.sw;if(!q||q.length<2)continue;c.save();c.globalCompositeOperation='lighter';c.lineCap='round';
    for(let i=1;i<q.length;i++){const a=q[i-1],b=q[i],k=b.t/9;c.strokeStyle=f.def.c.glow;c.globalAlpha=.55*k;c.lineWidth=18*k;c.beginPath();c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);c.stroke();
      c.strokeStyle='#fff';c.globalAlpha=.8*k;c.lineWidth=4*k;c.stroke()}c.restore()}
}
function drawBeam(c,f){const s=f.def.scale,hx=f.x+f.face*66*s,hy=f.y-180*s;c.save();c.globalCompositeOperation='lighter';
  const g=c.createLinearGradient(0,hy-18,0,hy+18);g.addColorStop(0,'rgba(127,224,255,0)');g.addColorStop(.5,'rgba(230,252,255,.95)');g.addColorStop(1,'rgba(127,224,255,0)');c.fillStyle=g;
  const len=650*s;c.fillRect(f.face>0?hx:hx-len,hy-16,len,32);glowDot(c,[hx,hy],46,'#7fe0ff');c.restore()}
// ---------------------------------------------------------------- presentation: VS splash, super banner, HUD
// One type family (Rajdhani, self-hosted; condensed system faces as fallback) and one colour rule: each hero's glow colour
// tints everything that belongs to them (portrait, health, meter, combo), P1 coral / P2 blue mark the players.
function poly(c,pts){c.beginPath();pts.forEach(([x,y],k)=>k?c.lineTo(x,y):c.moveTo(x,y));c.closePath()}
function spaced(c,px){if('letterSpacing' in c)c.letterSpacing=px+'px'}
const TOUCH=matchMedia('(pointer:coarse)').matches;
function drawVS(c){
  const t=170-G.vs,k=ease(clamp(t/22,0,1)),out=ease(clamp((t-150)/20,0,1));
  const TX=W*.535,BX=W*.465;
  c.save();c.fillStyle='#05060a';c.fillRect(0,0,W,H);
  for(const i of [0,1]){const f=G.F[i],col=f.def.c.glow,sgn=i?1:-1;
    c.save();c.beginPath();if(i===0){c.moveTo(0,0);c.lineTo(TX,0);c.lineTo(BX,H);c.lineTo(0,H)}else{c.moveTo(TX,0);c.lineTo(W,0);c.lineTo(W,H);c.lineTo(BX,H)}c.closePath();c.clip();
    const g=c.createLinearGradient(i?W:0,0,W/2,0);g.addColorStop(0,shade(col,-.42));g.addColorStop(.72,shade(col,-.84));g.addColorStop(1,'#05060a');c.fillStyle=g;c.fillRect(0,0,W,H);
    c.save();c.globalAlpha=.1*k;c.font=fnt(700,240);c.textAlign='center';c.textBaseline='middle';c.strokeStyle=col;c.lineWidth=2;c.strokeText(f.def.name,W*(i?.76:.24)-sgn*t*.9,H*.34);c.restore();
    c.globalCompositeOperation='lighter';c.strokeStyle=col;c.globalAlpha=.08;c.lineWidth=1;
    for(let j=0;j<30;j++){const y=(j*41+t*(i?7:-7))%(H+80)-40;c.beginPath();c.moveTo(0,y);c.lineTo(W,y+(i?-90:90));c.stroke()}
    c.restore();
    c.save();c.translate(W*(i?.74:.26)+sgn*(1-k)*-W*.5+sgn*out*W*.4,H*.99);c.scale(1.75,1.75);
    glowDot(c,[0,-150],200,col,.3);
    if(GL()){const im=window.PC3D.portrait(f.def.idx,600,800,i?'power':'win',i?-1:1);c.drawImage(im,-300/1.75,-800/1.75*.98,600/1.75,800/1.75)}
    else drawFighter(c,{...f,face:i?-1:1,grounded:true,x:0,y:0},mix(POSE.power,POSE.win,i?.3:.6),{portrait:true});
    c.restore()}
  const bg=c.createLinearGradient(0,H*.52,0,H);bg.addColorStop(0,'rgba(5,6,10,0)');bg.addColorStop(1,'rgba(5,6,10,.94)');c.fillStyle=bg;c.fillRect(0,H*.52,W,H*.48);
  const tg=c.createLinearGradient(0,0,0,110);tg.addColorStop(0,'rgba(5,6,10,.8)');tg.addColorStop(1,'rgba(5,6,10,0)');c.fillStyle=tg;c.fillRect(0,0,W,110);
  // divider: draws down the split, flashes as the VS lands
  const fl=clamp(1-Math.abs(t-16)/10,0,1);c.save();c.globalAlpha=(.45+fl*.55)*(1-out);c.strokeStyle='#fff';c.lineWidth=2+fl*5;c.shadowColor='#fff';c.shadowBlur=24*fl;
  c.beginPath();c.moveTo(TX,0);c.lineTo(lerp(TX,BX,k),H*k);c.stroke();c.restore();
  // name plates
  for(const i of [0,1]){const f=G.F[i],col=f.def.c.glow,kn=ease(clamp((t-10-i*6)/18,0,1)),right=i===1;
    c.save();c.globalAlpha=kn*(1-out);c.translate((right?W-64:64)+(1-kn)*(right?90:-90),0);c.textAlign=right?'right':'left';c.textBaseline='alphabetic';
    const who=i===0?'PLAYER 1':G.mode==='2p'?'PLAYER 2':'CPU';
    c.font=fnt(700,14);spaced(c,4);const ww=c.measureText(who).width+14;c.fillStyle=right?'#2f8cff':'#ff3d6e';c.fillRect(right?-ww:0,H-178,ww,22);
    c.fillStyle='#fff';c.fillText(who,right?-9:9,H-162);
    c.font=fnt(700,80);spaced(c,3);c.fillStyle='#fff';c.shadowColor='rgba(0,0,0,.6)';c.shadowBlur=16;c.fillText(f.def.name,0,H-90);c.shadowBlur=0;
    const nw=Math.min(c.measureText(f.def.name).width,440);c.fillStyle=col;c.fillRect(right?-nw*kn:0,H-78,nw*kn,4);
    c.font=fnt(700,20);spaced(c,5);c.fillStyle=col;c.fillText(f.def.tag.toUpperCase(),0,H-44);spaced(c,0);c.restore()}
  // VS emblem
  if(t>=8){const kv=clamp((t-8)/10,0,1),sc=1+(1-ease(kv))*1.6;c.save();c.globalAlpha=Math.min(1,kv*2)*(1-out);c.translate(W/2,H*.46);c.scale(sc,sc);
    c.save();c.rotate(Math.PI/4);c.fillStyle='#07080c';c.fillRect(-56,-56,112,112);c.strokeStyle='#fff';c.lineWidth=3;c.strokeRect(-56,-56,112,112);
    c.strokeStyle='rgba(255,255,255,.3)';c.lineWidth=1;c.strokeRect(-68,-68,136,136);c.restore();
    c.font=fnt(700,68);c.textAlign='center';c.textBaseline='middle';const vg=c.createLinearGradient(0,-28,0,28);vg.addColorStop(0,'#fff');vg.addColorStop(1,'#ff9db6');c.fillStyle=vg;c.fillText('VS',0,4);c.restore()}
  // header + skip hint
  c.save();c.globalAlpha=k*(1-out);c.textAlign='center';c.textBaseline='alphabetic';
  c.font=fnt(700,13);spaced(c,8);c.fillStyle='rgba(255,255,255,.55)';c.fillText('PARAGON CLASH',W/2,36);
  c.font=fnt(700,20);spaced(c,6);c.fillStyle='#fff';c.fillText(ARENA[G.stage]+(G.mode==='arcade'&&G.ladder?`  ·  FIGHT ${G.ladderI+1} OF ${G.ladder.length}`:'  ·  BEST OF 3'),W/2,66);
  c.font=fnt(600,12);spaced(c,4);c.fillStyle='rgba(255,255,255,.45)';c.fillText(TOUCH?'TAP TO SKIP':'J / ENTER TO SKIP',W/2,H-18);spaced(c,0);c.restore();
  c.restore();
}
function drawBanner(c,S){
  const t=S.t,k=ease(clamp(t/10,0,1)),out=clamp((t-38)/10,0,1),A=S.A,col=A.def.c.glow;
  c.save();c.globalAlpha=1-out;c.fillStyle='rgba(0,0,0,.5)';c.fillRect(0,0,W,H);
  c.translate(0,H*.64);c.transform(1,-.06,0,1,0,0);const x0=(1-k)*-W;
  const g=c.createLinearGradient(0,0,W,0);g.addColorStop(0,shade(col,-.15));g.addColorStop(.55,shade(col,-.65));g.addColorStop(1,'rgba(5,6,10,0)');c.fillStyle=g;c.fillRect(x0-20,-58,W+40,116);
  c.fillStyle='#fff';c.fillRect(x0-20,-62,W+40,3);c.fillRect(x0-20,59,W+40,3);
  c.textBaseline='middle';c.font=fnt(700,18);spaced(c,6);c.fillStyle='rgba(255,255,255,.88)';c.fillText(`${A.def.name}  ·  SUPER`,72+(1-k)*W*.4,-34);
  c.font=fnt(700,90);spaced(c,6);c.fillStyle='#fff';c.shadowColor=col;c.shadowBlur=24;c.fillText(A.def.sup,64+(1-k)*W*.6+t*.6,14);
  spaced(c,0);c.restore();
}
// HUD scale: on small screens (phones) the HUD is drawn up to 1.45x larger in a narrower virtual width, so text stays legible
function hudK(){const w=cv.clientWidth||W;return clamp(880/w,1,1.45)}
function drawHUD(c){
  const [a,b]=G.F;if(!a||!b)return;const K=hudK(),VW=W/K;
  c.save();
  const sh=c.createLinearGradient(0,0,0,120*K);sh.addColorStop(0,'rgba(4,5,8,.5)');sh.addColorStop(1,'rgba(4,5,8,0)');c.fillStyle=sh;c.fillRect(0,0,W,120*K);
  c.scale(K,K);
  const M=16,PS=60,TW=44,BY=18,BH=20,bx=M+PS+10,bw=VW/2-TW-12-bx;
  for(const f of [a,b])hudSide(c,f,M,PS,BY,BH,bx,bw,VW);
  hudTimer(c,VW/2,TW);
  c.restore();
  hudCombo(c,K);hudAnnounce(c);
}
// tall headgear (Graven's horns, Flailo's crown) is framed a little wider so it is not cut off
const HEADZ={graven:.82,flailo:.82,kitsune:.92};
function hudSide(c,f,M,PS,BY,BH,bx,bw,VW){
  const dir=f.i?-1:1,X=u=>dir>0?u:VW-u,P=pts=>poly(c,pts.map(([u,v])=>[X(u),v])),col=f.def.c.glow;
  const R=(u0,u1,y0,y1)=>{const x0=X(u0),x1=X(u1);c.fillRect(Math.min(x0,x1),y0,Math.abs(x1-x0),y1-y0)};
  c.textBaseline='middle';
  // portrait: cut corner, hero-tinted backing, accent rule underneath
  const py=BY-4;P([[M,py],[M+PS,py],[M+PS,py+PS-12],[M+PS-12,py+PS],[M,py+PS]]);
  const pg=c.createLinearGradient(0,py,0,py+PS);pg.addColorStop(0,shade(col,-.3));pg.addColorStop(1,'#06070a');c.fillStyle=pg;c.fill();
  c.save();c.clip();const img=heroArt(f.def.idx,200,200,'idle',-dir,true);if(img){const z=HEADZ[f.id]||1,sz=(PS+8)*z;c.drawImage(img,(dir>0?M-4:VW-M-PS-4)+(PS+8-sz)/2,py-2+(PS+8)*(1-z)*.9,sz,sz)}c.restore();
  c.lineWidth=1.5;c.strokeStyle='rgba(255,255,255,.6)';c.stroke();c.fillStyle=col;R(M,M+PS-14,py+PS+3,py+PS+6);
  // health: dark track, red damage trail, hero-coloured fill (hot red and pulsing under 25%), 10% ticks with a long tick at half
  const bar=[[bx,BY],[bx+bw,BY],[bx+bw-10,BY+BH],[bx,BY+BH]];
  c.fillStyle='rgba(0,0,0,.45)';P([[bx-3,BY-3],[bx+bw+3,BY-3],[bx+bw-9,BY+BH+3],[bx-3,BY+BH+3]]);c.fill();
  P(bar);c.fillStyle='rgba(12,14,20,.92)';c.fill();
  c.save();c.clip();
  const hp=Math.max(0,f.hp/1000),lag=Math.max(hp,f.lag/1000),low=hp<.25&&hp>0;
  if(lag>hp){c.fillStyle=low?'rgba(255,236,226,.8)':'#e8392f';R(bx,bx+bw*lag,BY,BY+BH);c.fillStyle='rgba(255,220,200,.85)';R(bx+bw*hp,bx+bw*hp+2,BY,BY+BH)}
  const hg=c.createLinearGradient(0,BY,0,BY+BH);
  if(low){const p=.5+.5*Math.sin(G.tick*.3);hg.addColorStop(0,'#ffc0b0');hg.addColorStop(.5,`rgb(255,${(50+50*p)|0},${(40+30*p)|0})`);hg.addColorStop(1,'#7a0c0c')}
  else{hg.addColorStop(0,shade(col,.6));hg.addColorStop(.45,col);hg.addColorStop(1,shade(col,-.4))}
  c.fillStyle=hg;R(bx,bx+bw*hp,BY,BY+BH);
  if(f.flashT>0){c.fillStyle='rgba(255,255,255,.5)';R(bx,bx+bw*hp,BY,BY+BH)}
  c.fillStyle='rgba(255,255,255,.25)';R(bx,bx+bw*hp,BY+2,BY+4);
  c.fillStyle='rgba(0,0,0,.5)';for(let i=1;i<10;i++){const u=bx+bw*i/10;R(u-.75,u+.75,i===5?BY:BY+BH*.55,BY+BH)}
  c.restore();
  P(bar);c.strokeStyle=low?'rgba(255,90,70,.9)':'rgba(255,255,255,.38)';c.lineWidth=1;c.stroke();
  // player tag + name
  const ny=BY+BH+8,tag=f.i===0?'P1':G.mode==='2p'?'P2':'CPU';
  c.font=fnt(700,12);spaced(c,1);const tw=c.measureText(tag).width+12;c.fillStyle=f.i?'#2f8cff':'#ff3d6e';R(bx,bx+tw,ny,ny+16);
  c.fillStyle='#fff';c.textAlign='center';c.fillText(tag,X(bx+tw/2),ny+8.5);
  c.font=fnt(700,19);spaced(c,2);c.textAlign=dir>0?'left':'right';c.fillStyle='#f4f6f9';c.fillText(f.def.name,X(bx+tw+8),ny+9);spaced(c,0);
  // round wins
  for(let i=0;i<2;i++){const u=bx+bw-24-i*22,won=G.wins[f.i]>i;P([[u+4,ny+3],[u+20,ny+3],[u+16,ny+13],[u,ny+13]]);
    c.fillStyle=won?'#ffd23f':'rgba(255,255,255,.08)';c.fill();c.strokeStyle=won?'#fff3c2':'rgba(255,255,255,.45)';c.lineWidth=1;c.stroke()}
  // super meter: three stocks (EX costs one, the super all three)
  const my=ny+24,mh=7,mw=Math.min(228,bw*.6),cw=(mw-8)/3,full=f.meter>=100;
  for(let i=0;i<3;i++){const u0=bx+i*(cw+4),v=clamp((f.meter-i*100/3)/(100/3),0,1),cell=[[u0+3,my],[u0+cw,my],[u0+cw-3,my+mh],[u0,my+mh]];
    P(cell);c.fillStyle='rgba(10,12,18,.85)';c.fill();c.strokeStyle='rgba(255,255,255,.28)';c.lineWidth=1;c.stroke();
    if(v>0){c.save();P(cell);c.clip();c.fillStyle=full?col:v>=1?'#8fd0ff':'#3d8fe0';R(u0,u0+cw*v,my,my+mh);
      if(full){const s=((G.tick*4+i*30)%(mw+120))-60;c.fillStyle='rgba(255,255,255,.6)';R(bx+s,bx+s+14,my,my+mh)}c.restore()}}
  c.font=fnt(700,13);spaced(c,3);c.textAlign=dir>0?'left':'right';
  if(full){c.globalAlpha=.65+.35*Math.sin(G.tick*.2);c.fillStyle=col;c.fillText('SUPER',X(bx+mw+8),my+4);c.globalAlpha=1}
  else if(f.meter>=100/3){c.fillStyle='#8fd0ff';c.fillText('EX',X(bx+mw+8),my+4)}
  spaced(c,0);
}
function hudTimer(c,cx,TW){
  c.save();c.translate(cx,0);
  poly(c,[[-TW,10],[TW,10],[TW-8,64],[-TW+8,64]]);c.fillStyle='rgba(10,12,18,.92)';c.fill();c.strokeStyle='rgba(255,255,255,.38)';c.lineWidth=1;c.stroke();
  c.fillStyle='rgba(255,255,255,.85)';c.fillRect(-TW+1,10,2*TW-2,2);
  const tm=Math.max(0,G.timer),hot=tm<=10&&!G.over;c.font=fnt(700,42);c.textAlign='center';c.textBaseline='middle';c.fillStyle=hot?'#ff4b3e':'#f4f6f9';
  const p=hot?1+.1*Math.max(0,1-(G.tick%60)/14):1;c.save();c.translate(0,39);c.scale(p,p);c.fillText(String(tm),0,1);c.restore();
  c.font=fnt(700,11);spaced(c,3);c.fillStyle='rgba(255,255,255,.75)';
  c.fillText(G.mode==='arcade'&&G.ladder?`FIGHT ${G.ladderI+1}/${G.ladder.length} · R${G.round}`:`ROUND ${G.round}`,0,78);spaced(c,0);
  c.restore();
}
function hudCombo(c,K){
  const cs=G.comboShow;if(!cs||cs.t<=0||cs.n<2)return;
  if(!G._cp||G._cp.n!==cs.n||G._cp.i!==cs.i)G._cp={n:cs.n,i:cs.i,t:G.tick};
  const f=G.F[cs.i],col=f.def.c.glow,pop=1+.3*Math.max(0,1-(G.tick-G._cp.t)/8),right=cs.i===1;
  c.save();c.globalAlpha=Math.min(1,cs.t/18);c.translate(right?W-24*K:24*K,166*K);c.scale(K,K);c.textBaseline='alphabetic';c.textAlign='left';
  const num=String(cs.n);c.font=fnt(700,72);const nw=c.measureText(num).width;c.font=fnt(700,22);spaced(c,3);const hw=c.measureText('HITS').width;spaced(c,0);
  const x0=right?-(nw+8+hw):0;
  c.save();c.translate(x0+nw/2,-26);c.scale(pop,pop);c.translate(-(x0+nw/2),26);
  c.font=fnt(700,72);c.shadowColor='rgba(0,0,0,.65)';c.shadowBlur=12;const g=c.createLinearGradient(0,-56,0,0);g.addColorStop(0,'#fff');g.addColorStop(1,col);c.fillStyle=g;c.fillText(num,x0,0);c.restore();
  c.font=fnt(700,22);spaced(c,3);c.fillStyle='#fff';c.shadowColor='rgba(0,0,0,.65)';c.shadowBlur=8;c.fillText('HITS',x0+nw+8,-8);c.shadowBlur=0;
  const cheer=cs.n>=10?'UNSTOPPABLE':cs.n>=7?'BRUTAL':cs.n>=4?'NICE':null;
  if(cheer){c.font=fnt(700,15);spaced(c,4);const w=c.measureText(cheer).width+22,cx0=right?-w:0;
    poly(c,[[cx0+8,8],[cx0+w,8],[cx0+w-8,30],[cx0,30]]);c.fillStyle=cs.n>=10?'#ff3d6e':col;c.fill();c.fillStyle=cs.n>=10?'#fff':'#07080c';c.textBaseline='middle';c.fillText(cheer,cx0+12,20)}
  spaced(c,0);c.restore();
}
function hudAnnounce(c){
  const an=G.announce;if(!an)return;
  const t=an.t,L=an.life,ki=ease(clamp(t/9,0,1)),ko=ease(clamp((t-(L-12))/12,0,1)),s=an.s;
  const kind=s==='K.O.'?'ko':s==='PERFECT'?'gold':s==='FIGHT!'?'go':(s==='TIME'||s==='DRAW')?'flat':'round';
  const col={ko:'#ff3b4a',gold:'#ffd23f',go:'#ff3d6e',flat:'#ffffff',round:'#3ff0e0'}[kind];
  const cy=H*.42,bh=(kind==='ko'?176:140)*ki;
  c.save();c.globalAlpha=1-ko;
  const g=c.createLinearGradient(0,0,W,0);g.addColorStop(0,'rgba(5,6,10,0)');g.addColorStop(.22,'rgba(5,6,10,.74)');g.addColorStop(.78,'rgba(5,6,10,.74)');g.addColorStop(1,'rgba(5,6,10,0)');
  c.fillStyle=g;c.fillRect(0,cy-bh/2,W,bh);
  const lw=W*.6*ki;c.fillStyle=col;c.fillRect(W/2-lw/2,cy-bh/2,lw,2);c.fillRect(W/2-lw/2,cy+bh/2-2,lw,2);
  const fs=kind==='ko'?170:kind==='round'?116:132;c.font=fnt(700,fs);spaced(c,kind==='ko'?16:8);c.textAlign='center';c.textBaseline='middle';
  c.translate(W/2+(1-ki)*-90+ko*90,cy+fs*.05);c.transform(1,0,-.12,1,0,0);const sc=t<6?1.25-.25*t/6:1;c.scale(sc,sc);
  const tg=c.createLinearGradient(0,-fs*.4,0,fs*.4);tg.addColorStop(0,'#fff');tg.addColorStop(.55,'#fff');tg.addColorStop(1,kind==='flat'?'#c9cfdb':col);
  c.shadowColor=col;c.shadowBlur=kind==='ko'?40:22;c.fillStyle=tg;c.fillText(s,0,0);c.shadowBlur=0;
  spaced(c,0);c.restore();
}
function drawTitleBg(c){
  if(!LAYERS.length)return;const L=LAYERS[G.stage];c.drawImage(L.sky,0,0,W,H);
  const ox=-(L.mid.width-W)/2+Math.sin(G.tick*.002)*120;c.drawImage(L.far,-(L.far.width-W)/2+Math.sin(G.tick*.002)*60,0);c.drawImage(L.mid,ox,10);c.drawImage(L.near,-(L.near.width-W)/2+Math.sin(G.tick*.002)*200,30);
  c.fillStyle='rgba(5,4,11,.25)';c.fillRect(0,0,W,H);
  const g=c.createLinearGradient(0,H*.7,0,H);g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(1,'rgba(0,0,0,.75)');c.fillStyle=g;c.fillRect(0,H*.6,W,H*.4);
  if(!TITLE.length)ROSTER.forEach((d,i)=>{const f=mkFighter(0,i);f.grounded=true;f.face=i<=3?1:-1;TITLE.push(f)});
  const xs=[.08,.22,.36,.5,.64,.78,.92],poses=['power','win','intro','power','win','power','intro'];
  TITLE.forEach((f,i)=>{const x=W*xs[i],y=H*.985,sc=.86+(i===3?.1:0);
    c.save();c.translate(x,y);c.scale(sc,sc);c.fillStyle='rgba(0,0,0,.5)';c.beginPath();c.ellipse(0,2,70,12,0,0,7);c.fill();
    glowDot(c,[0,-140],170,f.def.c.glow,.22);const bob=Math.sin(G.tick*.05+i)*2;c.translate(0,bob);
    const p=mix(POSE[poses[i]],POSE.idle,.15+(Math.sin(G.tick*.04+i)+1)*.08);drawFighter(c,f,p,{portrait:true});c.restore()});
  drawRain(c);
}
const TITLE=[];

// ---------------------------------------------------------------- loop
let last=0,acc=0;
let fightUI=null;
function loop(ts){
  requestAnimationFrame(loop);
  {const on=G.screen==='fight'&&!G.paused&&!(G.vs>0);if(on!==fightUI){fightUI=on;$('stage').classList.toggle('fighting',on)}}const dt=Math.min(.1,(ts-last)/1000||0);last=ts;
  if(G.screen==='fight'&&!G.paused){acc+=dt;let n=0;while(acc>=1/FPS&&n<5){acc-=1/FPS;n++;if(G.slow>0){G.slow--;if(G.slow%3)continue}step()}}
  else{G.tick++;acc=0}
  render();
}

// ---------------------------------------------------------------- menus
// Flow: title / mode select -> character select (P1 | roster | P2) -> arena select (not in Arcade) -> VS splash -> fight.
const OVS=['title','select','stagesel','keys','pause','end'];let curOv='title';
function show(id){curOv=id;for(const o of OVS)$(o).hidden=o!==id;if(id==='end')fillEnd();if(id==='pause')fillPause();
  if(id&&!TOUCH){const first=$(id).querySelector('.mode.prime,.pi.main,.stc.sel,#keysok,#again');if(first)setTimeout(()=>{if(curOv===id)first.focus({preventScroll:true})},30)}}
const ART={};
// hero art: the 3D renderer's cached portraits when it is running, else the 2D renderer's drawing
function heroArt(i,w,h,pose='idle',face=1,head=false){
  if(GL()){try{const im=window.PC3D.portrait(i,w,h,pose,face,head);if(im)return im}catch(e){}}
  const k=[i,w,h,pose,face,head].join(':');if(ART[k])return ART[k];
  const cnv=document.createElement('canvas');cnv.width=w;cnv.height=h;const c=cnv.getContext('2d');
  const f=mkFighter(0,i);f.grounded=true;f.face=face;const s=head?w/95:h/290;
  c.save();c.translate(w/2,head?h*2.85:h*.98);c.scale(s,s);drawFighter(c,f,POSE[pose]||POSE.idle,{portrait:true});c.restore();
  return (ART[k]=cnv);
}
const grid=$('grid');let cursor=0,picking=0;
function buildGrid(){
  grid.textContent='';
  ROSTER.forEach((d,i)=>{const b=document.createElement('button');b.type='button';b.className='card';b.id='card-'+d.id;b.style.setProperty('--cb',shade(d.c.glow,-.6));
    b.setAttribute('aria-label',`${d.name}, ${d.tag}`);const cnv=document.createElement('canvas');cnv.width=cnv.height=200;
    const n=document.createElement('b');n.textContent=d.name;b.append(cnv,n);
    b.addEventListener('click',()=>{cursor=i;confirmPick()});b.addEventListener('mouseenter',()=>{if(cursor!==i){cursor=i;markGrid()}});b.addEventListener('focus',()=>{if(cursor!==i){cursor=i;markGrid()}});grid.append(b)});
  paintGrid();markGrid();
}
function paintGrid(){[...grid.children].forEach((b,i)=>{const cnv=b.querySelector('canvas'),c=cnv.getContext('2d');c.clearRect(0,0,200,200);c.drawImage(heroArt(i,200,200,'idle',1,true),0,0,200,200)})}
const rate=(v,a,b)=>clamp(Math.round(1+4*(v-a)/(b-a)),1,5);
function fillSide(id,i,who,face){
  const side=$(id),cnv=side.querySelector('canvas');side.querySelector('.who').textContent=who;
  if(i<0){side.classList.add('empty');side.querySelector('.nm').textContent=G.mode==='arcade'?'6 RIVALS':'???';side.querySelector('.tg').textContent=G.mode==='arcade'?'one after another':'waiting';
    side.style.setProperty('--hc','#59606e');cnv.getContext('2d').clearRect(0,0,cnv.width,cnv.height);cnv.dataset.k='';return}
  side.classList.remove('empty');const d=ROSTER[i];side.style.setProperty('--hc',d.c.glow);
  side.querySelector('.nm').textContent=d.name;side.querySelector('.tg').textContent=d.tag;
  const r=[rate(d.speed,3.4,5.2),rate(d.jump,15.5,20),rate(d.scale,.9,1.12)];
  side.querySelectorAll('.stats i').forEach((bar,k)=>[...bar.children].forEach((u,j)=>u.classList.toggle('on',j<r[k])));
  const dd=side.querySelectorAll('.moves dd');dd[0].textContent=d.spName;dd[1].textContent=SPECIALS2[d.id].name;dd[2].textContent=d.sup;
  const key=i+':'+face+':'+(GL()?1:0);if(cnv.dataset.k!==key){cnv.dataset.k=key;const c=cnv.getContext('2d');c.clearRect(0,0,cnv.width,cnv.height);c.drawImage(heroArt(i,480,640,'idle',face),0,0,cnv.width,cnv.height)}
}
const MODE_NAME={arcade:'ARCADE',cpu:'VERSUS CPU','2p':'TWO PLAYERS'},DIFF_NAME=['EASY','NORMAL','HARD'];
function markGrid(){
  [...grid.children].forEach((b,i)=>{const p1=picking>0&&G.picks[0]===i,p2=picking>1&&G.picks[1]===i;b.classList.toggle('p1',p1);b.classList.toggle('p2',p2);b.classList.toggle('cur',i===cursor&&picking<2);
    b.querySelectorAll('.who').forEach(x=>x.remove());
    if(p1){const w=document.createElement('span');w.className='who';w.textContent='P1';b.append(w)}
    if(p2){const w=document.createElement('span');w.className='who p2';w.textContent=G.mode==='2p'?'P2':'CPU';b.append(w)}});
  const p2who=G.mode==='2p'?'P2':'CPU';
  fillSide('side1',picking===0?cursor:G.picks[0],'P1',1);
  fillSide('side2',G.mode==='arcade'?-1:picking===1?cursor:picking===2?G.picks[1]:-1,p2who,-1);
  const sel=$('select');sel.style.setProperty('--c1',shade(ROSTER[picking===0?cursor:G.picks[0]].c.glow,-.35));
  sel.style.setProperty('--c2',G.mode!=='arcade'&&picking>0?shade(ROSTER[picking===1?cursor:G.picks[1]].c.glow,-.35):'#14161c');
  const st=$('selstep');st.textContent=picking===0?'PLAYER 1':picking===1?(G.mode==='cpu'?'CPU OPPONENT':'PLAYER 2'):'READY';st.classList.toggle('p2',picking===1);
  $('selmode').textContent=MODE_NAME[G.mode]+(G.mode==='cpu'?' · '+DIFF_NAME[G.diff]:'');
  const d=ROSTER[cursor],bio=$('bio'),nb=document.createElement('b');nb.textContent=d.name;bio.textContent='';bio.append(nb,' — '+d.bio);
  $('go').textContent=picking<2?'CONFIRM':G.mode==='arcade'?'START ARCADE':'CHOOSE ARENA';
}
function moveCursor(dx){if(picking>1)return;cursor=(cursor+dx+ROSTER.length)%ROSTER.length;sfx.ui();markGrid();grid.children[cursor].focus({preventScroll:true})}
function confirmPick(){ac();sfx.ui();
  if(picking===0&&G.mode==='arcade'){G.picks[0]=cursor;picking=2;G.picks[1]=-1}
  else if(picking===0){G.picks[0]=cursor;picking=1;if(G.mode==='cpu'){let r;do{r=(Math.random()*ROSTER.length)|0}while(r===cursor);G.picks[1]=r;cursor=r}}
  else if(picking===1){G.picks[1]=cursor;picking=2}
  else{G.mode==='arcade'?arcadeStart():toStage();return}
  markGrid();
}
$('go').addEventListener('click',()=>{if(picking<2)confirmPick();else if(G.mode==='arcade')arcadeStart();else toStage()});
$('back').addEventListener('click',()=>{sfx.ui();
  if(picking===0){toMenu();return}
  if(picking===2&&G.mode==='arcade'){picking=0;cursor=G.picks[0];if(G.picks[1]<0)G.picks[1]=(G.picks[0]+1)%ROSTER.length}
  else if(picking===2){picking=1;cursor=G.picks[1]}else{picking=0;cursor=G.picks[0]}
  markGrid()});
function toSelect(mode){if(mode)G.mode=mode;ac();sfx.ui();picking=0;if(G.picks[1]<0)G.picks[1]=(G.picks[0]+1)%ROSTER.length;cursor=G.picks[0];G.screen='select';G.F=[];G.paused=false;show('select');$('pausebtn').hidden=true;markGrid();saveHot()}
function toMenu(){G.screen='title';G.F=[];G.paused=false;$('pausebtn').hidden=true;show('title')}
// arena select: the live 3D arena behind the menu follows the highlighted card
const ARENA_INFO=['Rain on a cluttered rooftop high above the harbour city: wet concrete, puddles and an overcast sky.',
  'A fighting deck on the rim of an orbital station, high over a half-lit ocean world.',
  'A rainy night rooftop above a dense harbour city, lit by neon signs.'];
const STH=[0,0,0];let stShown=0;
function toStage(){G.screen='stage';G.F=[];show('stagesel');stShown=G.tick;markStage();$('stmatch').textContent=`${ROSTER[G.picks[0]].name}  VS  ${ROSTER[G.picks[1]].name}`;paintThumbs()}
function markStage(){document.querySelectorAll('[data-stage]').forEach(x=>x.classList.toggle('sel',+x.dataset.stage===G.stage));
  $('stno').textContent='ARENA 0'+(G.stage+1);$('stname').textContent=ARENA[G.stage];$('stdesc').textContent=ARENA_INFO[G.stage]}
function pickStage(i){G.stage=(i+ARENA.length)%ARENA.length;sfx.ui();markStage();saveHot()}
// thumbnails: the 2D painted layers until the 3D view of that arena has been captured once
function paintThumbs(){document.querySelectorAll('.stc canvas').forEach((cnv,i)=>{if(STH[i]||!LAYERS.length)return;const c=cnv.getContext('2d'),L=LAYERS[i];
  c.save();c.scale(cnv.width/W,cnv.height/H);c.drawImage(L.sky,0,0,W,H);c.drawImage(L.far,-(L.far.width-W)/2,0);c.drawImage(L.mid,-(L.mid.width-W)/2,10);c.drawImage(L.near,-(L.near.width-W)/2,30);c.restore()})}
function grabThumb(){if(G.screen!=='stage'||G.tick-stShown<4)return;const i=STH.indexOf(0);if(i<0)return;
  const keep=G.stage;if(i!==keep){G.stage=i;window.PC3D.render()}
  const cnv=document.querySelectorAll('.stc canvas')[i];cnv.getContext('2d').drawImage($('g'),0,0,cnv.width,cnv.height);STH[i]=1;
  if(i!==keep){G.stage=keep;window.PC3D.render()}}
$('stback').addEventListener('click',()=>{sfx.ui();G.screen='select';show('select');markGrid()});
$('stgo').addEventListener('click',()=>startMatch());
function fillPause(){const [a,b]=G.F;if(!a)return;const p=$('pinfo'),B=s=>{const e=document.createElement('b');e.textContent=s;return e};p.textContent='';
  p.append(B(a.def.name),' vs ',B(b.def.name),`  ·  Round ${G.round}  ·  ${ARENA[G.stage]}`)}
function fillEnd(){const win=G.wins[0]>=2?0:G.wins[1]>=2?1:-1;if(win<0||!G.F[win])return;const f=G.F[win];$('endbox').style.setProperty('--hc',f.def.c.glow);
  $('endk').textContent=G.mode==='arcade'?'ARCADE':G.mode==='cpu'?(win===0?'VICTORY':'DEFEAT'):'MATCH RESULT';
  const cnv=$('endimg'),c=cnv.getContext('2d');c.clearRect(0,0,cnv.width,cnv.height);c.drawImage(heroArt(f.def.idx,480,640,'win',-1),0,0,cnv.width,cnv.height)}
function menuKey(e){
  const k=e.code,onBtn=document.activeElement&&document.activeElement.tagName==='BUTTON';
  if(curOv==='title'){const items=[...document.querySelectorAll('#title .mode')],i=items.indexOf(document.activeElement);
    if(k==='KeyS'||k==='ArrowDown'){items[(i+1)%items.length].focus();e.preventDefault()}
    else if(k==='KeyW'||k==='ArrowUp'){items[i<=0?items.length-1:i-1].focus();e.preventDefault()}
    else if(k==='KeyJ')(i>=0?items[i]:items[0]).click()}
  else if(curOv==='select'){if(k==='KeyA'||k==='ArrowLeft')moveCursor(-1);else if(k==='KeyD'||k==='ArrowRight')moveCursor(1);
    else if(k==='KeyJ'||(k==='Enter'&&!onBtn))$('go').click();else if(k==='Escape'||k==='KeyK')$('back').click()}
  else if(curOv==='stagesel'){if(k==='KeyA'||k==='ArrowLeft')pickStage(G.stage-1);else if(k==='KeyD'||k==='ArrowRight')pickStage(G.stage+1);
    else if(k==='KeyJ'||(k==='Enter'&&!onBtn))startMatch();else if(k==='Escape'||k==='KeyK')$('stback').click()}
  else if(curOv==='keys'&&(k==='Escape'||k==='KeyJ'))$('keysok').click();
}
$('vcpu').addEventListener('click',()=>toSelect('cpu'));$('varc').addEventListener('click',()=>toSelect('arcade'));$('v2p').addEventListener('click',()=>toSelect('2p'));
document.querySelectorAll('[data-diff]').forEach(b=>b.addEventListener('click',()=>{G.diff=+b.dataset.diff;document.querySelectorAll('[data-diff]').forEach(x=>x.classList.toggle('sel',x===b));sfx.ui();saveHot()}));
document.querySelectorAll('[data-stage]').forEach(b=>{b.addEventListener('click',()=>{const i=+b.dataset.stage;if(G.screen==='stage'&&i===G.stage&&b.classList.contains('sel')){startMatch();return}pickStage(i)});
  b.addEventListener('mouseenter',()=>{if(+b.dataset.stage!==G.stage)pickStage(+b.dataset.stage)});b.addEventListener('focus',()=>{if(+b.dataset.stage!==G.stage)pickStage(+b.dataset.stage)})});
let keysFrom='title';
function openKeys(from){keysFrom=from;show('keys')}
$('help').addEventListener('click',()=>{if(curOv==='keys')return;if(G.screen==='fight'&&!G.paused)togglePause();openKeys(curOv||'title')});
$('mkeys').addEventListener('click',()=>{sfx.ui();openKeys('title')});
$('pkeys').addEventListener('click',()=>openKeys('pause'));
$('keysok').addEventListener('click',()=>show(keysFrom==='pause'&&!(G.screen==='fight'&&G.paused)?null:keysFrom));
function togglePause(){if(G.screen!=='fight')return;G.paused=!G.paused;show(G.paused?'pause':null)}
$('pausebtn').addEventListener('click',togglePause);
$('resume').addEventListener('click',togglePause);
$('restart').addEventListener('click',()=>{G.paused=false;startMatch()});
$('tosel').addEventListener('click',()=>{G.paused=false;toSelect()});
$('tomenu').addEventListener('click',()=>{sfx.ui();toMenu()});
$('again').addEventListener('click',()=>{if(G.mode==='arcade'){if(G.arcNext==='next')G.ladderI++;if(G.arcNext==='restart'){arcadeStart();return}arcadeFight()}else startMatch()});
$('tosel2').addEventListener('click',()=>toSelect());
$('mute').addEventListener('click',()=>{SND.on=!SND.on;$('mute').textContent=SND.on?'Sound on':'Sound off';$('mute').setAttribute('aria-pressed',String(!SND.on));if(SND.on){ac();sfx.ui()}});
// tapping the VS splash skips it (same as the light-attack key)
cv.addEventListener('pointerdown',()=>{if(G.screen==='fight'&&G.vs>0&&G.vs<150)G.vs=Math.min(G.vs,20)});
if(TOUCH){$('touch').classList.add('on');$('stage').classList.add('touch');$('wrap').classList.add('tch')}
if(document.fonts&&document.fonts.load)Promise.all([500,600,700].map(w=>document.fonts.load(`${w} 20px Rajdhani`))).catch(()=>{});

// ---------------------------------------------------------------- hot reload state
function saveHot(){}
function start(data){
  if(data&&typeof data==='object'){if(Number.isInteger(data.diff))G.diff=clamp(data.diff,0,2);if(Number.isInteger(data.stage))G.stage=clamp(data.stage,0,2);if(Array.isArray(data.picks)&&data.picks.length===2)G.picks=data.picks.map(x=>clamp(x|0,0,ROSTER.length-1));if(data.mode==='2p'||data.mode==='arcade')G.mode=data.mode}
  document.querySelectorAll('[data-diff]').forEach(x=>x.classList.toggle('sel',+x.dataset.diff===G.diff));
  document.querySelectorAll('[data-stage]').forEach(x=>x.classList.toggle('sel',+x.dataset.stage===G.stage));
  buildStages();buildGrid();fit();
  if(data&&data.screen==='select')toSelect();
  requestAnimationFrame(loop);
  if(document.fonts)document.fonts.ready.then(()=>buildGrid()).catch(()=>{});
}
window.claude?.hot?.snapshot?.(()=>({diff:G.diff,stage:G.stage,picks:G.picks,mode:G.mode,screen:G.screen==='title'?'title':'select'}));
window.claude?.hot?.ready?window.claude.hot.ready(start):start(window.claude?.hot?.data??{});
// test hook (used by automated checks; harmless)
window.__pc={G,startMatch,toSelect,toStage,toMenu,toMode:toMenu,show,step,ROSTER,arcadeStart,drawFighter,POSE,mix};
ROSTER.forEach((d,i)=>d.idx=i);
window.__pcAPI={G,skel,cloth,wobble,DESIGN,BUILD,palette,ROSTER,POSE,mix,W,H,GROUND,STAGE_W,mkFighter,
  onReady(){paintGrid();if(G.screen==='select')markGrid()}};
}
