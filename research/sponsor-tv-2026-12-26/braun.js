// Twelve TVs after things Braun made, from photos of each (braun.py has the list).
// Same shape as tvs.js: state in, [width, height, svg] out. All are 440 x 330, four
// tiles by three, with a screen of about 4:3 for the ads.
const W=440,H=330;
const hs=(x,y,w,n,gap,h,f)=>many(n,i=>R(x,y+i*gap,w,h,h/2,f));                 // slots lying down
const vs=(x,y,h,n,gap,w,f)=>many(n,i=>R(x+i*gap,y,w,h,w/2,f));                 // slots standing
const body=(y,h,r,edge,face,hi)=>R(0,y,W,h,r,edge)+R(0,y,W,h-4,r,face)+R(1.5,y+1.5,W-3,h-7,r-1,'none',`stroke="${hi}" stroke-width="1.200"`);
const turn=(a,x,y)=>`transform="rotate(${a} ${x} ${y})"`;
const line=(x1,y1,x2,y2,c,w=1)=>P(`M${x1} ${y1}L${x2} ${y2}`,c,w);
const at=(x,y,r,deg)=>[x+r*Math.sin(deg*Math.PI/180),y-r*Math.cos(deg*Math.PI/180)];
const ticks=(x,y,r1,r2,from,to,n,c,w=1)=>many(n,i=>{const a=from+(to-from)*i/(n-1),p=at(x,y,r1,a),q=at(x,y,r2,a);return line(p[0].toFixed(1),p[1].toFixed(1),q[0].toFixed(1),q[1].toFixed(1),c,w)});
Object.assign(TV,{
 // The HF 1 television, 1958. A dished front, two rows of slots and one white key.
 J1:s=>[W,H,`${R(34,318,60,12,1,'#2b2e2f')}${R(346,318,60,12,1,'#2b2e2f')}${body(0,322,9,'#87928f','#c0cac7','#dbe2e0')}
  <path d="${bulge(48,14,344,244,7,66)}" fill="#a3aeab"/><path d="${bulge(50,18,340,240,7,64)}" fill="#d3dbd8"/><path d="${bulge(54,20,332,234,7,60)}" fill="#b2bdba"/>
  ${screen(80,38,280,198,s,46,9)}
  ${vs(20,272,33,14,6.6,3.4,'#262a2b')}${vs(330,272,33,14,6.6,3.4,'#262a2b')}
  ${R(208,s.off?275:277,24,10,1.5,'#8f9a97')}${R(208,s.off?273:276,24,9,1.5,'#fbfbf8')}${tiny(220,303,'mbrd','#33393a','middle',9)}`],
 // The FS 1000 colour television, 1967. The two scales in orange and red, wired to the keys.
 J2:s=>{const lit=!s.off,Y=i=>226+i*15;return [W,H,`${R(30,322,60,8,1,'#a9adae')}${R(350,322,60,8,1,'#a9adae')}${body(0,325,8,'#59544f','#8d8782','#aaa49f')}
  <path d="${bulge(16,34,312,248,9,46)}" fill="#1a1a1a"/><path d="${bulge(18,37,308,242,9,44)}" fill="none" stroke="#4d4a48" stroke-width="1.500"/>
  ${screen(32,50,280,216,s,32,9)}
  ${line(341,2,341,320,'#5f5a55',1.2)}${line(387,2,387,320,'#5f5a55',1.2)}${line(341,128,387,128,'#5f5a55',1.2)}${hs(347,24,34,17,5.7,2.6,'#2a2826')}
  ${R(393,12,40,300,5,'#6d6863')}${R(393,14,40,298,5,'#7f7974')}${tiny(400,28,'mbrd','#1f1d1c','start',7.5)}
  ${many(3,i=>C(405,45+i*21,7.6,'#4c4844')+C(405,44+i*21,7,'#222')+P(`M405 ${43+i*21}v-5`,'#cfcac4',1.2,turn([s.snd?50:-120,-30,60][i],405,44+i*21))+R(416,40+i*21,12,1.2,0,'#1f1d1c')+R(416,43.5+i*21,8,1.2,0,'#1f1d1c'))}
  ${R(399,108,28,92,1,'#1d1b1a')}${R(400,109,11,90,0,lit?'#e79745':'#8a6a48')}${R(415,109,11,90,0,lit?'#e4492d':'#85463b')}
  ${many(15,i=>R(400,113+i*6,i%3?3:6,1,0,'#4a2c12')+R(415,113+i*6,i%3?3:6,1,0,'#5e130a'))}
  ${lit?R(398,118+s.ch*17,15,2,0,'#fff')+R(413,184-s.ch*15,15,2,0,'#fff'):''}
  ${P('M405.500 200v6q0 5 4 8M420.500 200v6q0 5-4 8','#1d1b1a',1.200)}
  ${many(6,i=>C(413,Y(i)+1,6.6,'#4c4844')+C(413,Y(i),6,i===s.ch&&lit?'#46423e':'#222')+(i<5?tiny(424,Y(i)+2.6,i+1,i===s.ch&&lit?'#ffb27a':'#1f1d1c','start',7):''))}`]},
 // A model for a portable television, 1962. The door folds open beside it.
 J3:s=>{const lit=!s.off;return [W,H,`<path d="M292 26 432 42q5 1 5 6L430 320q0 5-5 4L292 303z" fill="#737985"/><path d="M292 29 429 45q4 1 4 5L427 316q0 4-4 3L292 299z" fill="#a4abb7"/>
  <path d="M297 70 322 74 332 92 392 101 402 88 431 92V128L297 113z" fill="#959dab"/><path d="M297 70 322 74q3 1 4 4l3 9q1 4 5 5l53 8q5 1 7-3l5-7q2-3 5-2l29 4M297 113l132 15" fill="none" stroke="#6b7280" stroke-width="1.300"/>
  <path d="M70 12Q70 3 80 3H212Q222 3 222 12" fill="none" stroke="#2b2c2f" stroke-width="8"/>${R(66,9,9,8,1,'#c9ccd0')}${R(217,9,9,8,1,'#c9ccd0')}
  ${R(0,14,294,30,8,'#35363a')}${R(0,24,294,306,6,'#7a808b')}${R(0,24,294,302,6,'#b1b7c1')}${R(1.5,25.5,291,298,5,'none','stroke="#ccd1d8" stroke-width="1.200"')}
  ${R(16,36,262,38,4,'#8a919d')}${R(17,37.500,260,35.500,3,'#a3aab5')}${many(6,j=>grid(22+(j%2)*2,42+j*5.2,63,1,4,.95,'#69707c'))}
  ${screen(26,92,242,182,s,24,6)}
  ${tiny(16,307,'mbrd','#33363c','start',8.5)}${many(3,i=>C(86+i*28,305,8.6,'#767c88')+C(86+i*28,304,8,'#33353a')+P(`M${86+i*28} 303v-6`,'#d8dce2',1.3,turn([s.snd?50:-120,s.ch*60-120,30][i],86+i*28,304)))}
  ${[[200,lit],[240,s.snd]].map(([x,on])=>R(x,299,28,9,1.5,'#22242a')+R(on?x+14:x+1.5,300.5,12.5,6,1,on?'#d9432f':'#6c727e')).join('')}`]},
 // The SK 4 radio and record player, 1956. White sheet metal between two boards of elm.
 J4:s=>{const lit=!s.off,wood=x=>R(x,0,17,H,2,'#8a5424')+R(x,0,17,H-3,2,'#c08345')+[4,7.5,11,13.5].map((d,i)=>P(`M${x+d} 2q${i%2?2:-1.6} ${80+i*22} 0 160t0 ${H-168}`,'#a56b33',.8)).join('');
  return [W,H,`${R(15,8,410,H-14,0,'#b7b2a3')}${R(15,8,410,H-20,0,'#ece7da')}${R(15,2,410,7,0,'#cfd9da')}${R(15,2,410,2,0,'#eef4f4')}
  ${R(28,22,300,228,10,'#8e9b98')}${R(28,22,300,226,10,'#aab7b4')}${screen(41,34,274,202,s,22,7)}
  ${tiny(342,34,'mbrd','#3b3d3b','start',9)}
  ${many(2,i=>C(353,63+i*32,9.5,'#b3ae9f')+C(353,61.500+i*32,9,'#9fa8a4')+C(353,61.500+i*32,6.5,'#b9c1bd')+P(`M353 ${61+i*32}v-6`,'#4b524f',1.300,turn([s.snd?50:-120,20][i],353,61.500+i*32)))}
  ${R(382,24,26,96,1,'#9b9688')}${R(383,25,24,94,1,'#fbf9f1')}${many(18,i=>R(386,30+i*5,i%3?4:8,.8,0,'#5a5b57')+R(i%3?401:397,30+i*5,i%3?3:7,.8,0,'#5a5b57'))}${lit?R(383,33+s.ch*19,24,1.6,0,'#d23c28'):''}
  ${many(5,i=>{const on=i===s.ch&&lit,x=341+i*14;return R(x,139,12.5,18,1,'#8c948f')+R(x,on?141:137,12.5,on?16:18,1,on?'#8f9994':'#b9c1bd')+tiny(x+6.2,171,i+1,'#4b4d4a','middle',7.5)})}
  ${C(388,212,18.500,'#b3ae9f')}${C(388,210,18,'#9fa8a4')}${C(388,210,14,'#b9c1bd')}${P('M388 206v-8','#4b524f',1.600,turn(s.ch*50-100,388,210))}
  ${hs(40,266,196,7,6.8,3,'#34352f')}${hs(262,266,140,7,6.8,3,'#34352f')}${wood(0)}${wood(W-17)}`]},
 // The regie 510 receiver, 1972. Black, with the dial lit orange and one orange key.
 J5:s=>{const lit=!s.off,or=lit?'#ff6b35':'#7d4630',wh=lit?'#f0efe9':'#85857f';return [W,H,`${R(26,322,44,8,1,'#0d0e0f')}${R(370,322,44,8,1,'#0d0e0f')}${body(0,325,6,'#0c0d0e','#2a2c2e','#46494c')}
  ${screen(25,26,270,198,s,18,6)}
  ${C(330,34,8,'#111')}${C(330,33,7.400,lit?'#3fae5c':'#2c5c3b')}${tiny(344,36.500,'on','#d9d8d2','start',8)}${tiny(424,36.500,'mbrd','#d9d8d2','end',9)}
  ${R(317,54,107,44,2,'#0f1011')}${[318,371].map((x,i)=>`<path d="M${x+7} 80q19.500-17 39 0" fill="none" stroke="${lit?'#efe3c0':'#77735f'}" stroke-width="5" stroke-dasharray="3.500 1"/>`+P(`M${x+26.5} 96V70`,or,1.300,turn(lit?[-24+s.ch*9,18-s.ch*7][i]:-38,x+26.500,98))).join('')}
  ${many(5,i=>R(318+i*22.500,112,15,20,7.500,'#0f1011')+R(319+i*22.500,112,13,18,6.500,i===1&&s.snd?'#9a9a94':'#dcdbd5'))}
  ${many(3,i=>{const x=335+i*35.500;return ticks(x,170,17,20.500,-135,135,9,'#b9b8b2',.9)+C(x,171.500,13,'#0f1011')+C(x,170,12.500,'#6a6d70')+C(x,170,9.500,'#85888b')+P(`M${x} 166v-7`,'#1b1c1d',1.600,turn([s.snd?70:-130,-20,30][i],x,170))+tiny(x,201,['sound','bass','tone'][i],'#b9b8b2','middle',7.500)})}
  ${R(17,242,338,70,2,'#0c0d0e')}${R(18,243,336,68,2,'#17191a')}
  ${many(37,i=>R(28+i*8.700,i%4?253:251,.9,i%4?4:6,0,or)+R(28+i*8.700,270,.9,i%4?3:5,0,wh))}${many(9,i=>tiny(33+i*35,265,88+i*2.5|0,or,'middle',7.500)+tiny(33+i*35,283,[150,170,200,250,300,400,600,800,1200][i],wh,'middle',7))}${line(24,267,348,267,lit?'#b08a5a':'#5a4a36',1)}
  ${lit?R(58+s.ch*62,248,2.4,23,0,'#ff6b35')+R(52+s.ch*62,269,14,3,0,'#ff6b35'):''}
  ${C(34,298,2.800,lit?'#54d07a':'#29452f')}${many(8,i=>{const on=i===s.ch&&lit,x=66+i*37;return C(x,299.500,8,'#060707')+C(x,298,7.600,on?'#ff6b35':'#e9e8e2')+(i<5?tiny(x+13,300.800,i+1,wh,'middle',7.500):'')})}
  ${[258,296].map((y,i)=>C(392,y+2,17,'#0c0d0e')+C(392,y,16.500,'#d3d2cc')+C(392,y,13.500,'#f1f0ea')+C(392,y,3,i?'#c9c8c2':or)).join('')}`]},
 // The ET 66 calculator, 1987. Round domed keys, green and red for on and off, one yellow.
 J6:s=>{const lit=!s.off,K={g:['#2f3b36','#506059','#fff'],k:['#1b1b1c','#45464a','#fff'],b:['#4a322b','#745349','#fff'],y:['#eda51d','#ffce62','#1b1b1c']};
  const key=(c,r,t,k)=>{const x=342+c*24.300,y=126+r*31,on=lit&&t===String(s.ch+1),[f,h,i]=K[k];return C(x,y+1.500,11.500,'#111112')+C(x,y,11,on?'#f3f2ee':f)+`<path d="M${x-8} ${y+2}A8.500 8.500 0 0 1 ${x+3} ${y-8}A11 11 0 0 0 ${x-8} ${y+2}z" fill="${on?'#fff':h}"/>`+tiny(x,y+3.800,t,on?'#1b1b1c':i,'middle',10.500)};
  const SEG=['bc','abged','abgcd','fgbc','afgcd'][s.ch],S={a:[384,37,12,2.600],b:[395.500,38.500,2.600,10],c:[395.500,51,2.600,10],d:[384,60,12,2.600],e:[382,51,2.600,10],f:[382,38.500,2.600,10],g:[384,48.500,12,2.600]};
  return [W,H,`<path d="M10 0H430q10 0 10 10V298q0 32-32 32H32Q0 330 0 298V10Q0 0 10 0z" fill="#141415"/><path d="M10 0H430q10 0 10 10V294q0 32-32 32H32Q0 326 0 294V10Q0 0 10 0z" fill="#302f2f"/><path d="M10 1.500H430q8.500 0 8.500 8.500V294" fill="none" stroke="#55534f" stroke-width="1.200"/>
  ${screen(26,40,280,212,s,14,5)}${tiny(20,297,'mbrd','#efeeea','start',17)}
  ${R(328,20,96,58,3,'#474542')}${R(330,23,92,55,2,'#5b5955')}${R(337,30,78,40,4,lit?'#b8bda6':'#8f9384')}
  ${lit?[...SEG].map(k=>R(...S[k],1,'#22251d')).join('')+tiny(345,64,'ch','#22251d','start',8):''}
  ${[[342,'#1f5b3a','#5da37a'],[366.300,'#c5281f','#ff8a78']].map(([x,f,h],i)=>C(x,99,7,'#141415')+C(x,98,6.500,lit||i?f:'#1c3b2a')+C(x-2,95.500,1.800,h)).join('')}
  ${key(0,0,'−','g')}${key(1,0,'+','g')}${key(2,0,'♪','g')}${key(3,0,'○','g')}
  ${key(0,1,'4','k')}${key(1,1,'5','k')}${key(2,1,'·','k')}${key(3,1,'÷','b')}
  ${key(0,2,'1','k')}${key(1,2,'2','k')}${key(2,2,'3','k')}${key(3,2,'×','b')}
  ${key(0,3,'0','k')}${key(1,3,'·','b')}${key(2,3,'=','y')}${key(3,3,'+','b')}
  ${hs(332,246,92,6,8,3,'#141415')}`]},
 // The HLD 4 hair dryer, 1970. Bright shiny plastic, black slots and one black knob.
 J7:s=>[W,H,`${body(0,H,40,'#bf7d04','#f9b410','#ffd569')}<path d="M44 5H396" stroke="#ffe08d" stroke-width="3" stroke-linecap="round"/>
  ${screen(30,56,284,214,s,32,8)}
  ${many(18,i=>{const cut=i>6&&i<11;return R(cut?345:336,52+i*8.600,cut?31:40,4.400,2.200,'#231a0c')+R(380,52+i*8.600,cut?31:40,4.400,2.200,'#231a0c')})}
  ${R(334,225,88,56,28,'none','stroke="#cf8b08" stroke-width="1.500"')}${R(335,226.500,88,56,28,'none','stroke="#ffd261" stroke-width="1"')}
  ${C(394,254.500,18.500,'#c98406')}${C(394,253,18,'#1d1a17')}${C(394,253,14,'#322e2a')}${C(...at(394,253,9,s.off?-130:s.ch*36-72),2.700,'#fff')}${tiny(356,256.500,'mbrd','#231a0c','middle',9.500)}
  ${many(5,i=>{const p=at(394,253,22.500,i*36-72);return C(p[0].toFixed(1),p[1].toFixed(1),1.300,'#7c4f00')})}`],
 // The phase 1 alarm clock, 1971. A red shell, a black front, and numbers that flip.
 J8:s=>{const lit=!s.off,flip=(x,y,w,h,t,z)=>R(x-4,y-4,w+8,h+8,2,'#08090a')+R(x,y,w,h,2,'#3b3d40')+R(x,y+h/2,w,h/2,2,'#2d2f32')+(t===''?'':`<text x="${x+w/2}" y="${y+h/2+z*.36}" text-anchor="middle" font-family="Geist" font-weight="500" font-size="${z}" fill="#f4f3ef">${t}</text>`)+R(x,y+h/2-.7,w,1.400,0,'#08090a');
  return [W,H,`${R(34,320,372,10,2,'#aeb2b4')}${R(4,0,432,120,26,'#7d0f17')}${R(4,0,432,60,26,'#b81f2a')}<path d="M34 3H406" stroke="#de5a60" stroke-width="2" stroke-linecap="round"/>
  ${R(48,8,96,14,6,'#8f151e')}${R(49,8,94,12,5,'#c62a35')}${line(58,14,134,14,'#8f151e',1.300)}${R(232,8,160,14,6,'#8f151e')}${R(233,8,158,12,5,'#c62a35')}
  ${R(0,28,W,296,26,'#08090a')}${R(0,28,W,292,26,'#1d1f21')}${R(1.500,29.500,W-3,288,25,'none','stroke="#3d4043" stroke-width="1.200"')}
  ${screen(26,60,286,216,s,20,6)}
  ${flip(343,64,68,76,lit?s.ch+1:'',62)}${flip(343,162,30,32,lit?'o':'',0)}${flip(381,162,30,32,'',0)}
  ${lit?tiny(358,182,'of','#f4f3ef','middle',13)+tiny(396,183,'5','#f4f3ef','middle',17):''}
  ${hs(341,218,72,7,7,2.600,'#08090a')}${tiny(377,292,'mbrd','#e7e6e1','middle',10)}`]},
 // The AB 1 alarm clock, 1987. A white dial on black, and the yellow hand on the channel.
 J9:s=>{const lit=!s.off,x=374,y=112,a=s.ch*72-144;return [W,H,`${R(300,0,92,14,3,'#1e5934')}${R(300,0,92,10,3,lit?'#38935a':'#2f6e47')}${R(24,322,60,8,1,'#0e0f10')}${R(356,322,60,8,1,'#0e0f10')}${body(7,318,20,'#101112','#2c2d2f','#4c4e51')}
  ${screen(26,50,280,212,s,22,7)}
  ${C(x,y,50,'#141516')}${C(x,y,48.500,'#4a4c4f')}${C(x,y,47,'#18191a')}
  ${ticks(x,y,41,44.500,0,354,60,'#c9c8c4',.8)}${ticks(x,y,39,44.500,-144,144,5,'#fff',1.800)}
  ${many(5,i=>{const p=at(x,y,30,i*72-144);return tiny(p[0].toFixed(1),(p[1]+4.500).toFixed(1),i+1,'#fff','middle',13)})}
  ${P(`M${x} ${y}V${y-19}`,'#3d9a5b',2.200,turn(s.snd?52:-52,x,y))}
  ${lit?`<path d="M${x-1.300} ${y+13}h2.600l-.5-53h-1.600z" fill="#ffc414" ${turn(a,x,y)}/>`:`<path d="M${x-1.300} ${y+13}h2.600l-.5-53h-1.600z" fill="#8a701f" ${turn(180,x,y)}/>`}${C(x,y,6,lit?'#ffc414':'#8a701f')}
  ${grid(334,190,17,11,5,1.250,'#101112')}
  ${R(333,262,34,13,2,'#17181a')}${R(s.off?334:350,263.500,16,10,1.500,s.off?'#a83328':'#38935a')}${tiny(372,272,s.off?'off':'on','#c9c8c4','start',8.500)}${tiny(415,300,'mbrd','#efeeea','end',11)}`]},
 // The micron plus shaver, about 1980. Steel with rubber dots, in a black frame with a sliding key.
 J10:s=>{const lit=!s.off,y=66+s.ch*17;return [W,H,`${R(0,0,W,H,30,'#0d0e0f')}${R(0,0,W,H-4,30,'#25272a')}
  ${R(16,6,408,26,9,'#74797b')}${R(16,6,408,23,9,'#cdd1d2')}${many(4,j=>grid(28+(j%2)*2.500,11+j*4.300,77,1,5,1.050,'#7f8587'))}${R(24,7.500,392,1.500,0,'#f3f5f5')}
  ${R(12,38,416,278,22,'#6f7375')}${R(12,38,416,275,22,'#bfc3c4')}${R(13.500,39.500,413,271,21,'none','stroke="#e3e6e6" stroke-width="1.200"')}
  ${many(24,j=>many(43,i=>{const x=24+(j%2)*4.700+i*9.400,y=50+j*11,free=(a,b,w,h)=>x<a-4||x>a+w+4||y<b-4||y>b+h+4;
   return x<420&&y<304&&!(x>405&&y>296)&&!(x<30&&y>296)&&free(20,49,308,238)&&free(338,46,80,122)&&free(366,284,60,16)?C(x,y+.5,2.500,'#8f9496')+C(x,y,2.300,'#1d1f21'):''}))}
  ${R(20,49,308,238,30,'#25272a')}${screen(34,62,280,212,s,22,7)}
  ${R(338,46,80,122,5,'#0d0e0f')}${R(338,46,80,119,5,'#2e3134')}
  ${R(352,58,26,96,3,'#141517')}${many(5,i=>tiny(396,69+i*17.500+3,i+1,i===s.ch&&lit?'#fff':'#7e8386','middle',9.500))}
  ${R(350,y-7,30,19,2.500,'#070808')}${R(350,y-8,30,18,2.500,'#474b4f')}${many(3,i=>R(354,y-3.500+i*4,22,1.500,.7,'#1b1d1f'))}${C(406,s.off?152:69+s.ch*17.500,2.200,lit?'#5fd07f':'#5a3a36')}
  ${tiny(388,296.500,'mbrd','#1d1f21','middle',12)}`]},
 // The HT 2 toaster, 1963. A steel plate held by two black ends, and the browning dial.
 J11:s=>{const lit=!s.off,x=388,y=246,seg=(i,c)=>{const a=-100+i*40,o=a+37,p=at(x,y,34,a),q=at(x,y,34,o),u=at(x,y,23,o),v=at(x,y,23,a);return `<path d="M${p.map(n=>n.toFixed(1))}A34 34 0 0 1 ${q.map(n=>n.toFixed(1))}L${u.map(n=>n.toFixed(1))}A23 23 0 0 0 ${v.map(n=>n.toFixed(1))}z" fill="${c}"/>`};
  return [W,H,`${R(40,320,26,10,1,'#0b0c0d')}${R(360,320,26,10,1,'#0b0c0d')}${R(20,12,320,306,0,'#101112')}${R(24,6,312,6,0,'#8d9294')}
  ${R(26,14,312,294,0,'#a9adae')}${R(26,14,312,292,0,'#e3e5e4')}${R(26,14,312,1.500,0,'#fff')}
  ${screen(44,48,276,208,s,14,5)}
  ${R(0,2,27,320,5,'#08090a')}${R(0,2,27,316,5,'#1f2123')}${line(25.500,6,25.500,314,'#3e4144',1)}
  ${R(338,2,102,320,5,'#08090a')}${R(338,2,102,316,5,'#1f2123')}${line(339.500,6,339.500,314,'#3e4144',1)}
  ${tiny(352,30,'mbrd','#f0efeb','start',14)}
  ${R(352,50,74,122,3,'#0c0d0e')}${R(386,54,6,112,2,'#050606')}${R(346,(lit?142:58)+4,86,17,2,'#7d8284')}${R(346,lit?142:58,86,17,2,'#cfd2d2')}${R(348,(lit?142:58)+1.500,82,1.500,0,'#f4f5f5')}
  ${C(x,y,38,'#0c0d0e')}<path d="M${x-37} ${y+7}A37 37 0 1 1 ${x+37} ${y+7}z" fill="#f2e6c6"/>
  ${['#f6d98a','#f3bd55','#ee9a35','#e4742a','#cf4a20'].map((c,i)=>seg(i,c)).join('')}
  ${many(5,i=>{const p=at(x,y,28.500,-81.500+i*40);return tiny(p[0].toFixed(1),(p[1]+3).toFixed(1),i+1,'#2a1d10','middle',8.500)})}
  ${C(x,y+2,20.500,'#0c0d0e')}${C(x,y,20,'#a7abab')}${ticks(x,y,17,20,0,350,36,'#83888a',1)}${C(x,y,15.500,'#c9cccb')}${R(x-1.200,y-15,2.400,15,0,'#1f2123',turn(-81.500+s.ch*40,x,y))}`]},
 // The KM 3 kitchen machine, 1957. The arm over the bowl, a blue-green underside, a blue dial.
 J12:s=>{const lit=!s.off,x=379,y=236;return [W,H,`${R(36,316,50,14,4,'#1f2122')}${R(352,316,50,14,4,'#1f2122')}
  <path d="M8 300q0-14 14-14H330V24H410q10 0 12 12l17 260q2 26-22 26H22Q8 322 8 308z" fill="#b5b2a7"/><path d="M8 298q0-14 14-14H330V24H410q10 0 12 12l17 256q2 26-22 26H22Q8 318 8 304z" fill="#eeebe1"/>
  <path d="M34 46H336V62H48q-14 0-14-16z" fill="#2f6b72"/><path d="M34 44H336V57H48q-14 0-14-13z" fill="#4b8d94"/>
  <path d="M26 18Q26 2 42 2L396 0q18 0 21 18l4 30H40q-14 0-14-14z" fill="#b5b2a7"/><path d="M26 18Q26 2 42 2L396 0q18 0 21 18l3.500 26H40q-14 0-14-12z" fill="#f3f0e7"/><path d="M38 5.500 398 3.500" stroke="#fff" stroke-width="2.200" stroke-linecap="round"/>
  <path d="M334 47.500H422M332 112.500H427" stroke="#8f8c81" stroke-width="1.500" fill="none"/>
  ${C(366,24,6.500,'#b5b2a7')}${C(366,22.500,6,'#fffdf6')}
  <path d="M18 66H330V78H324L310 262q-2 24-26 24H64q-24 0-26-24L24 78H18z" fill="#aeb0ab"/><path d="M18 64H330V76H324L310 260q-2 24-26 24H64q-24 0-26-24L24 76H18z" fill="#fbfaf5"/>${vs(26,65.500,9,38,8,1.200,'#dcdad1')}
  ${screen(49,88,250,182,s,30,6)}
  ${tiny(379,86,'mbrd','#2a2b2a','middle',15)}${many(5,i=>grid(352+(i%2)*3.500,130+i*6.500,i%2?8:9,1,7,1.500,'#8f8c81'))}
  ${C(x,y-41,2.600,lit?'#d8412f':'#b9a49c')}${C(x,y+2,35,'#b5b2a7')}${C(x,y,34,'#3f7c98')}${C(x,y,32,'#5c97b2')}
  ${many(5,i=>{const p=at(x,y,25.500,i*50-100);return tiny(p[0].toFixed(1),(p[1]+3.200).toFixed(1),i+1,'#fff','middle',9.500)})}
  <g ${turn(s.off?180:s.ch*50-100,x,y)}>${R(x-7,y-17,16,36,3,'#3a708a')}${R(x-8,y-18,16,36,3,'#fbfaf5')}${R(x-1,y-16,2,9,0,'#2a2b2a')}</g>`]},
});
