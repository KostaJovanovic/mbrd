// Five more TVs, same shape as TV.A: state in, [width, height, svg] out. Height is always 330.
const many=(n,f)=>Array.from({length:n},(_,i)=>f(i)).join('');
const grid=(x,y,cols,rows,gap,r,fill)=>many(cols*rows,i=>`<circle cx="${x+(i%cols)*gap}" cy="${y+Math.floor(i/cols)*gap}" r="${r}" fill="${fill}"/>`);
const tiny=(x,y,t,fill,a='middle',size=9)=>`<text x="${x}" y="${y}" text-anchor="${a}" font-family="Geist" font-weight="500" font-size="${size}" fill="${fill}">${t}</text>`;
const DOT={0:'01110 10001 10001 10001 10001 10001 01110',1:'00100 01100 00100 00100 00100 00100 01110',2:'01110 10001 00001 00110 01000 10000 11111',3:'11110 00001 00001 01110 00001 00001 11110',4:'00010 00110 01010 10010 11111 00010 00010',5:'11111 10000 11110 00001 00001 10001 01110'};
const dots=(d,x,y,g,r,on,off)=>DOT[d].split(' ').map((row,j)=>[...row].map((c,i)=>c==='1'||off?`<circle cx="${x+i*g}" cy="${y+j*g}" r="${r}" fill="${c==='1'?on:off}"/>`:'').join('')).join('');
Object.assign(TV,{
 // Braun: white, a strict grid, one dial, one yellow button.
 D:s=>{const a=-60+s.ch*30,cx=367,cy=182;return [430,330,`<rect x="52" y="316" width="34" height="14" fill="#2c2e30"/><rect x="344" y="316" width="34" height="14" fill="#2c2e30"/>
  <rect width="430" height="320" rx="12" fill="#c9cac8"/><rect width="430" height="315" rx="12" fill="#f1f1ef"/>
  <path d="M313.500 0V315" stroke="#dcdcd9" stroke-width="1.500"/>
  ${screen(30,33,254,249,s,24)}
  ${grid(332,34,8,8,10,2.600,'#3a3c3e')}
  ${many(5,i=>{const t=(-60+i*30-90)*Math.PI/180;return tiny(cx+44*Math.cos(t),cy+44*Math.sin(t)+3,i+1,i===s.ch&&!s.off?'#1c1c1c':'#8b8d8c','middle',10)})}
  <circle cx="${cx}" cy="${cy}" r="33" fill="#cfd0ce"/><circle cx="${cx}" cy="${cy-1}" r="31.500" fill="#fbfbfa"/>
  <rect x="${cx-1.500}" y="${cy-28}" width="3" height="17" fill="#1c1c1c" transform="rotate(${a} ${cx} ${cy-1})"/>
  <circle cx="345" cy="254" r="13" fill="#3a3c3e"/><rect x="344" y="243" width="2" height="9" fill="#f1f1ef" transform="rotate(${s.snd?50:-130} 345 254)"/>
  <circle cx="389" cy="254" r="13" fill="${s.off?'#d9dad8':'#f4b400'}"/>
  ${tiny(345,281,'sound','#6d6f6e')}${tiny(389,281,s.off?'off':'on','#6d6f6e')}`]},
 // Teenage Engineering: light metal, four coloured knobs, a row of round keys, a silly little display.
 E:s=>{const K=['#2b6be0','#1fa35b','#f6f6f5','#f4511e'],lit=!s.off;return [430,330,`<rect width="430" height="330" rx="14" fill="#a9adaf"/><rect width="430" height="324" rx="14" fill="#dcdedf"/>
  ${[[13,13],[417,13],[13,311],[417,311]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="4.500" fill="#b4b8ba"/><path d="M${x-2} ${y}h4M${x} ${y-2}v4" stroke="#6b7073" stroke-width="1.200"/>`).join('')}
  ${screen(33,33,252,205,s,12)}
  ${K.map((c,i)=>{const x=333+(i%2)*56,y=49+(i>>1)*54;return `<circle cx="${x}" cy="${y+2}" r="22" fill="#a9adaf"/><circle cx="${x}" cy="${y}" r="22" fill="${c}"/><circle cx="${x}" cy="${y}" r="15" fill="none" stroke="#000" stroke-opacity=".14" stroke-width="1.500"/><rect x="${x-1.500}" y="${y-19}" width="3" height="10" rx="1.500" fill="${i===2?'#33373a':'#fff'}" transform="rotate(${[s.ch*50-100,35,-70,s.snd?80:-130][i]} ${x} ${y})"/>`}).join('')}
  <rect x="308" y="138" width="106" height="58" rx="5" fill="#101213"/>
  ${lit?`${many(13,i=>{const h=[8,16,26,14,30,20,34,24,12,28,18,10,6][(i+s.ch*3)%13];return `<rect x="${316+i*7.200}" y="${188-h}" width="4.400" height="${h}" fill="${['#2b6be0','#1fa35b','#f6f6f5','#f4511e'][i%4]}"/>`})}<circle cx="403" cy="149" r="3" fill="#f4511e"/>`:'<path d="M338 160l8 8M346 160l-8 8M376 160l8 8M384 160l-8 8M350 182h22" stroke="#4a5053" stroke-width="2" stroke-linecap="round"/>'}
  ${grid(313,211,13,5,8,1.700,'#6b7073')}
  ${many(9,i=>{const x=15+i*45,ch=i<5,on=ch&&i===s.ch&&lit,m=x+20;const g=ch?`<text x="${m}" y="288" text-anchor="middle" font-family="Geist" font-weight="500" font-size="13" fill="${on?'#fff':'#33373a'}">${i+1}</text>`
   :[`<path d="M${m+3} 279l-6 5 6 5z" fill="#33373a"/>`,`<path d="M${m-3} 279l6 5-6 5z" fill="#33373a"/>`,`<path d="M${m-6} 284q3-8 6 0t6 0" fill="none" stroke="#33373a" stroke-width="1.700"/>`,`<circle cx="${m}" cy="284" r="4.500" fill="${lit?'#f4511e':'#9da2a5'}"/>`][i-5];
   return `<rect x="${x}" y="263" width="40" height="42" rx="5" fill="#c6c9cb"/><circle cx="${m}" cy="285.500" r="16.500" fill="#a4a8ab"/><circle cx="${m}" cy="284" r="16.500" fill="${on?'#f4511e':'#f3f4f4'}"/>${g}`})}`]},
 // Nothing: a clear shell, the insides on show, light strips, dot-matrix number, one red dot.
 F:s=>{const lit=!s.off,strip=d=>`<path d="${d}" fill="none" stroke="#767b7f" stroke-width="10" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${lit?'#fff':'#a3a8ab'}" stroke-width="5.500" stroke-linecap="round"/>`;
  const scr=screen(42,42,246,212,s,20).replace(/<text [^>]*fill="#9dff8a"[^>]*>\d<\/text>/,`<g>${dots(s.ch+1,62,62,5,3.600,'#1b1c1d')}${dots(s.ch+1,62,62,5,2.100,'#fff')}</g>`);
  return [430,330,`<rect x="1.500" y="1.500" width="427" height="327" rx="32" fill="#fff" fill-opacity=".3" stroke="#fff" stroke-opacity=".85" stroke-width="2"/>
  <rect x="11" y="11" width="408" height="308" rx="23" fill="#d5d8da"/>
  <rect x="22" y="22" width="286" height="252" rx="18" fill="#eceeef"/>
  ${scr}
  <rect x="318" y="22" width="90" height="104" rx="14" fill="#eceeef"/>
  <circle cx="363" cy="74" r="25" fill="#c3c7ca"/>${[21,17,13,9].map(r=>`<circle cx="363" cy="74" r="${r}" fill="none" stroke="#969b9f" stroke-width="1.300"/>`).join('')}<circle cx="363" cy="74" r="4.500" fill="#5d6266"/>
  ${strip('M333.800 57A34 34 0 0 1 391 54.500')}${strip('M394.500 87A34 34 0 0 1 336 95')}
  <rect x="318" y="134" width="90" height="58" rx="12" fill="#141516"/>
  ${dots(0,331,145,6,2.300,lit?'#fff':'#34373a','#2a2c2e')}${dots(s.ch+1,371,145,6,2.300,lit?'#fff':'#34373a','#2a2c2e')}
  <rect x="318" y="200" width="90" height="74" rx="12" fill="#eceeef"/>
  <path d="M328 212h26v14h20v-14h24M328 236h14l8 8h20l8-8h20M328 262h30" fill="none" stroke="#a9aeb1" stroke-width="1.600"/>
  <rect x="349" y="238" width="26" height="22" rx="2.500" fill="#5d6266"/><rect x="380" y="250" width="16" height="11" rx="2" fill="#8d9296"/>
  <circle cx="394" cy="214" r="5" fill="${lit?'#e5252a':'#8c5557'}"/>
  ${strip('M36 296H150')}
  ${many(9,i=>`<path d="M172 ${286.500+i*2.500}H262" stroke="#8d9296" stroke-width="1.100"/>`)}<rect x="164" y="283" width="12" height="27" rx="2" fill="#5d6266"/><rect x="258" y="283" width="12" height="27" rx="2" fill="#5d6266"/>
  <rect x="282" y="283" width="126" height="27" rx="6" fill="#bfc4c7"/>${many(4,i=>`<rect x="${290+i*9}" y="291" width="5" height="11" fill="#8d9296"/>`)}
  ${[[27.500,28],[302,28],[27.500,268],[302,268],[398,296.500]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="3.400" fill="#a9aeb1"/><path d="M${x-2} ${y}h4" stroke="#5d6266" stroke-width="1"/>`).join('')}`]},
 // A globe on a stand, like a space helmet.
 G:s=>[330,330,`<path d="M92 300h146l22 30H70z" fill="#b9bcbd"/><path d="M92 300h146l17 23H75z" fill="#dfe1e1"/>
  <defs><clipPath id="g${++uid}"><circle cx="165" cy="157" r="157"/></clipPath></defs>
  <circle cx="165" cy="157" r="157" fill="#c4c7c8"/><g clip-path="url(#g${uid})"><circle cx="157" cy="146" r="161" fill="#f6f7f7"/></g>
  <rect x="27" y="49" width="276" height="204" rx="92" fill="#1a1b1d"/>
  ${screen(54,64,222,174,s,64,0)}
  ${knob(165,281,14,s.ch*42-60,'#1a1b1d','#c4c7c8')}${[127,203].map((x,i)=>`<circle cx="${x}" cy="278" r="7" fill="${i?(s.off?'#b0b4b5':'#e8452f'):'#1a1b1d'}"/>`).join('')}`],
 // Yellow and rubber, made to be dropped.
 H:s=>[430,330,`<path d="M118 34V20Q118 8 130 8H300Q312 8 312 20V34" fill="none" stroke="#2b2e31" stroke-width="15"/>
  <rect y="27" width="430" height="303" rx="40" fill="#b98d00"/><rect y="27" width="430" height="295" rx="40" fill="#fccb15"/>
  ${[[0,27,1,1],[430,27,-1,1],[0,322,1,-1],[430,322,-1,-1]].map(([x,y,a,b])=>`<path d="M0 78V40Q0 0 40 0H78Q70 26 48 30 30 34 27 52 24 72 0 78Z" fill="#3b3f43" transform="translate(${x} ${y}) scale(${a} ${b})"/>`).join('')}
  <rect x="33" y="55" width="278" height="240" rx="34" fill="#3b3f43"/>
  ${screen(51,72,242,206,s,28)}
  <rect x="331" y="92" width="62" height="96" rx="18" fill="#3b3f43"/><path d="M331 140h62" stroke="#24272a" stroke-width="2"/><path d="M352 124l10-12 10 12zM352 156l10 12 10-12z" fill="#fccb15"/>
  ${many(4,i=>`<rect x="333" y="${204+i*9}" width="58" height="4.500" rx="2.200" fill="#8f6d00"/>`)}
  <circle cx="362" cy="258" r="14" fill="#3b3f43"/><circle cx="362" cy="258" r="9.500" fill="${s.off?'#7d2a22':'#ef3b2a'}"/>`]
});
// Third round, after looking at real products. Needs more.js's helpers (many, grid, tiny, dots).
const R=(x,y,w,h,r,f,e='')=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${f}" ${e}/>`;
const C=(x,y,r,f,e='')=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${f}" ${e}/>`;
const P=(d,st,w,e='')=>`<path d="${d}" fill="none" stroke="${st}" stroke-width="${w}" ${e}/>`;
Object.assign(TV,{
 // Living-room set: screen over a strip of small controls, two blocks of slots, a red pointer, a stem.
 D1:s=>[372,330,`<path d="M175 286h22v26h-22z" fill="#6f7476"/><path d="M178 286h5v26h-5z" fill="#c9cccd"/><path d="M186 306 262 322q6 2 5 5l-1 3H106l-1-3q-1-3 5-5z" fill="#2b2d2f"/>
  ${R(0,0,372,292,9,'#b4b6b5')}${R(0,0,372,288,9,'#dcdddb')}
  ${R(22,14,328,212,34,'#17191a')}${R(25.500,17.500,321,205,31,'none','stroke="#54585a" stroke-width="1.500"')}
  ${screen(40,31,292,178,s,28,5)}
  ${P('M0 236.500H372','#b9bbba',1.500)}
  ${many(2,j=>many(19,i=>R(20+i*4.600,249+j*16,2.200,13,0,'#4a4d4e')))}
  ${many(3,i=>C(146+i*25,264,7.500,'#232526')+`<path d="M${146+i*25} 264v-6" stroke="#dcdddb" stroke-width="1.500" transform="rotate(${[s.snd?60:-110,-20,35][i]} ${146+i*25} 264)"/>`+tiny(146+i*25,251,['sound','light','tone'][i],'#6d7071','middle',6.500))}
  ${P('M234 250.500H352','#8d9091',1)}${many(25,i=>P(`M${234+i*4.900} 250.500v${i%6?-3:-5.500}`,'#8d9091',.8))}
  ${s.off?'':R(243.200+s.ch*22.500,242,2,12,0,'#e2401f')}
  ${many(5,i=>R(235+i*22.500,261,18.500,i===s.ch&&!s.off?9:12,1.500,'#232526')+tiny(244.200+i*22.500,281.500,i+1,'#6d7071','middle',7))}`],
 // Portable: aluminium, a flat handle, a black scale with fine white lines, one orange button.
 D2:s=>[446,330,`<path d="M70 26V8q0-6 6-6H370q6 0 6 6V26h-9V11H79V26z" fill="#8f9394"/>${R(79,2,288,9,3,'#33363a')}
  ${R(0,24,446,306,7,'#8f9394')}${R(0,24,446,302,7,'#c9cccd')}${R(3,27,440,296,5,'none','stroke="#e8eaea" stroke-width="1"')}
  ${R(14,38,288,226,22,'#17191a')}${R(17.500,41.500,281,219,19,'none','stroke="#54585a" stroke-width="1.500"')}
  ${screen(31,55,254,192,s,20,6)}
  ${grid(18,276,57,8,5,1.350,'#6f7476')}
  ${R(314,38,118,144,3,'#17191a')}
  ${many(5,i=>{const y=54+i*27,on=i===s.ch&&!s.off;return tiny(323,y+3,i+1,on?'#ff7a45':'#c9cccd','middle',8)+P(`M332 ${y}H388`,on?'#ff7a45':'#8f9394',1)+many(12,j=>P(`M${332+j*5.100} ${y}v${(j+i*2)%4?-3:-6}`,on?'#ff7a45':'#8f9394',.8))})}
  ${s.off?'':P(`M${345+s.ch*8} 46V174`,'#e2401f',1.400)}
  ${C(411,66,14.500,'#eeefee')}${C(411,66,2,'#b4b6b5')}${C(411,108,14.500,'#eeefee')}${C(411,108,3.200,'#e2401f')}
  ${many(3,i=>tiny(330+i*30,202,['sound','tone','light'][i],'#4a4d4e','middle',7)+C(330+i*30,218,10,'#4e5254')+C(330+i*30,218,7.500,'#33363a')+`<path d="M${330+i*30} 217v-7" stroke="#eeefee" stroke-width="1.500" transform="rotate(${[s.snd?60:-120,-30,40][i]} ${330+i*30} 218)"/>`)}
  ${many(3,i=>R(324+i*30,240,12,18,1.500,'#33363a')+R(325.500+i*30,i%2?250:241.500,9,7,1,'#8f9394'))}
  ${many(4,i=>C(419,204+i*20,7.500,'#8f9394')+C(419,203+i*20,7.500,i===3?(s.off?'#b08a7c':'#f0562a'):'#f3f4f3'))}
  ${P('M314 278H432','#a4a8a9',1)}${tiny(314,296,'channels 1–5','#4a4d4e','start',8)}${tiny(432,296,s.off?'off':'on','#4a4d4e','end',8)}`],
 // Matt metal recorder: a big wheel, three slab keys, one orange dot, a tiny black display.
 E1:s=>{const lit=!s.off;return [446,330,`${R(398,0,7,20,2,'#a5a9ab')}${R(0,70,12,120,5,'#b0b4b6')}${P('M3 130h6','#7c8184',1.500)}
  ${R(6,10,440,320,9,'#9ba0a2')}${R(6,10,440,315,9,'#d3d5d6')}
  ${screen(38,38,256,192,s,13,5)}
  ${tiny(316,38,'TV–5','#33373a','start',15)}
  ${R(378,22,56,30,4,'#0e1011')}${lit?`<text x="384" y="36" font-family="Geist" font-weight="700" font-size="11" fill="#fff">CH ${s.ch+1}</text><text x="384" y="47" font-family="Geist" font-weight="500" font-size="7.500" fill="#b9bdbf">0:0${s.ch+3}.41</text>${R(421,41,8,6,1,'#fff')}`:''}
  ${C(375,132,63,'#a5a9ab')}${C(375,131,62,'#d9dbdc')}${C(375,131,59,'none','stroke="#c0c3c5" stroke-width="1"')}
  <g transform="rotate(${s.ch*50} 375 131)">${P('M331 175 419 87','#aeb2b4',1)}${C(375,131,15,'#aeb2b4')}<path d="M364.400 141.600A15 15 0 0 1 385.600 120.400z" fill="#7c8184"/>${C(379,137,1.300,'#d9dbdc')}${C(370,126,1.300,'#d9dbdc')}${C(383,128,1.300,'#d9dbdc')}</g>
  ${C(414,205,9,'#a5a9ab')}${C(414,204,9,'#dfe1e2')}${C(395,218,9,'#a5a9ab')}${C(395,217,9,'#dfe1e2')}${P('M411 204h6M414 201v6M392 217h6','#6b7073',1.200)}
  ${C(326,212,6,'#b4b8ba')}${grid(341,206,4,3,5,1.200,'#7c8184')}
  ${P('M6 250.500H446','#7c8184',1.500)}
  <path d="M7 252h95.500v73H15q-8 0-8-8z" fill="#dcdedf"/>${many(3,i=>(i?R(7+i*97,252,95.500,73,0,'#dcdedf'):'')+P(`M${103.200+i*97} 251V325`,'#7c8184',1.500))}
  <path d="M27 268l-8 5 8 5z" fill="#33373a"/><path d="M117 268l8 5-8 5z" fill="#33373a"/>${C(219,273,5.500,lit?'#f4511e':'#a5a9ab')}
  ${many(2,i=>R(338+i*38,264,3.500,48,1.700,'#8b9093'))}${R(329,s.snd?270:296,21.500,9,2,'#f1f2f2')}${R(367,280,21.500,9,2,'#f1f2f2')}${many(6,i=>P(`M408 ${266+i*9}h${i%5?7:13}`,'#8b9093',1))}
  ${R(426,268,9,9,1.500,s.snd?'#f4511e':'#b4b8ba')}`]},
 // White instrument: every part sits in its own square of one grid, with black gaps between.
 E2:s=>{const u=38,lit=!s.off,ox=12,oy=11,m=(c,r,w,h,f='#ebecea')=>R(ox+c*u+1,oy+r*u+1,w*u-2,h*u-2,3,f),cx=(c,w=1)=>ox+(c+w/2)*u,cy=(r,h=1)=>oy+(r+h/2)*u;
  const key=(c,r,g)=>m(c,r,1,1)+C(cx(c),cy(r)+1.200,14.500,'#c3c5c3')+C(cx(c),cy(r),14.500,'#f8f8f7')+g(cx(c),cy(r));
  const num=(n)=>(x,y)=>(n===s.ch&&lit?C(x,y,14.500,'#f4511e'):'')+`<text x="${x}" y="${y+4.500}" text-anchor="middle" font-family="Geist" font-weight="500" font-size="12.500" fill="${n===s.ch&&lit?'#fff':'#33373a'}">${n+1}</text>`;
  const kn=(c,col,a)=>m(c,4,1,1)+C(cx(c),cy(4)+2,14.500,'#b9bbb9')+C(cx(c),cy(4),14.500,'#f8f8f7')+C(cx(c),cy(4),7,col)+`<path d="M${cx(c)} ${cy(4)-9}v-4" stroke="#33373a" stroke-width="1.800" transform="rotate(${a} ${cx(c)} ${cy(4)})"/>`;
  const ic=d=>(x,y)=>`<path d="${d}" transform="translate(${x} ${y})" fill="#33373a"/>`,ln=d=>(x,y)=>`<path d="${d}" transform="translate(${x} ${y})" fill="none" stroke="#33373a" stroke-width="1.600"/>`;
  return [442,330,`${R(0,0,442,330,11,'#a9acab')}${R(0,0,442,325,11,'#dfe0de')}${R(ox-1,oy-1,11*u+2,8*u+2,4,'#191b1c')}
  ${m(0,0,8,6)}${screen(ox+18,oy+18,8*u-36,6*u-36,s,14,5)}
  ${m(8,0,2,2)}${Array.from({length:121},(_,i)=>{const a=i%11-5,b=(i/11|0)-5;return a*a+b*b<30?C(cx(8,2)+a*5.400,cy(0,2)+b*5.400,1.600,'#33373a'):''}).join('')}
  ${key(10,0,(x,y)=>C(x,y,5,lit?'#f4511e':'#b9bbb9'))}${key(10,1,ln('M-6 0q3-8 6 0t6 0'))}
  ${m(8,2,3,2,'#0e1011')}${lit?`${[cx(8,3)-26,cx(8,3)+26].map(x=>C(x,cy(2,2)-6,15,'none','stroke="#fff" stroke-width="1.600"')+C(x,cy(2,2)-6,4,'none','stroke="#fff" stroke-width="1.600"')+many(3,i=>`<path d="M${x} ${cy(2,2)-13}v-5" stroke="#fff" stroke-width="1.600" transform="rotate(${i*120+s.ch*35} ${x} ${cy(2,2)-6})"/>`)).join('')}${P(`M${ox+8*u+12} ${cy(2,2)+21}h52`,'#f4511e',2.500)}${P(`M${ox+8*u+66} ${cy(2,2)+21}h36`,'#4d8dff',2.500)}`:P(`M${cx(8,3)-18} ${cy(2,2)-9}l8 8m0-8l-8 8M${cx(8,3)+10} ${cy(2,2)-9}l8 8m0-8l-8 8M${cx(8,3)-9} ${cy(2,2)+13}h18`,'#565b5e',2)}
  ${kn(8,'#25305c',s.ch*45-90)}${kn(9,'#c99a4b',30)}${kn(10,'#f4511e',s.snd?80:-130)}
  ${key(8,5,ic('M3-6-5 0 3 6z'))}${key(9,5,ic('M-3-6 5 0-3 6z'))}${key(10,5,ic('M-4.500-4.500h9v9h-9z'))}
  ${many(5,i=>key(i,6,num(i)))}${many(6,i=>key(5+i,6,[0,1,3,4].includes(i)?(x,y)=>C(x,y,9,'#191b1c'):ln('M-5-3h10M-5 0h10M-5 3h6')))}
  ${many(11,i=>m(i,7,1,1)+R(cx(i)-12,oy+7*u+5,24,29.500,10,'#c3c5c3')+R(cx(i)-12,oy+7*u+4,24,29,10,'#f8f8f7'))}`]},
 // White and clear: rings pressed round the screen, a round dot display, two black lenses, one red square.
 F1:s=>{const lit=!s.off,scr=screen(50,52,240,186,s,34,3).replace(/<text [^>]*fill="#9dff8a"[^>]*>\d<\/text>/,`<g>${dots(s.ch+1,76,74,5,3.600,'#1b1c1d')}${dots(s.ch+1,76,74,5,2.100,'#fff')}</g>`);
  const screw=(x,y)=>C(x,y,4.300,'#c3c6c8')+C(x,y,3,'#26292b')+P(`M${x-1.700} ${y}h3.400`,'#8b9093',.9);
  const lens=(x,y,a)=>C(x,y,22,'#c9cccd')+C(x,y,20,'#17191a')+C(x,y,14,'#292d30')+C(x,y,8,'#0b0c0d')+C(x-4,y-5,2.200,'#5d6569')+`<path d="M${x} ${y-15.500}v-3" stroke="#fff" stroke-width="2" transform="rotate(${a} ${x} ${y})"/>`;
  return [446,330,`${R(1,1,444,328,44,'#fff','fill-opacity=".34" stroke="#fff" stroke-width="2"')}${R(9,9,428,312,37,'#cfd2d4')}
  <path d="M46 11H312V278q0 0-22 0H226q-12 0-12 12v7q0 12-12 12H46Q11 309 11 284V46Q11 11 46 11z" fill="#f1f2f3"/>
  <path d="M316 11H400Q435 11 435 46V146H316z" fill="#e6e8e9"/><path d="M316 150H435V226H316z" fill="#f1f2f3"/>
  <path d="M316 230H435V284Q435 319 400 319H232q-13 0-13-13v-8q0-14 14-14h70q13 0 13-13z" fill="#e6e8e9"/>
  ${many(4,i=>R(39-i*3.300,41-i*3.300,262+i*6.600,208+i*6.600,41+i*3,'none','stroke="#cdd1d3" stroke-width="1.200"'))}
  ${R(39,41,262,208,41,'#aeb3b6')}${R(41,43,258,204,39,'#dfe2e3')}
  ${scr}
  ${C(376,78,50,'#c3c7c9')}${C(376,78,47.500,'#111314')}
  ${Array.from({length:225},(_,i)=>{const a=i%15-7,b=(i/15|0)-7;if(a*a+b*b>50)return '';const on=lit&&DOT[s.ch+1].split(' ').some((row,j)=>[...row].some((c,k)=>c==='1'&&b===j-3&&a===k-2));return R(376+a*5.900-2.300,78+b*5.900-2.300,4.600,4.600,.8,on?'#fff':'#24282a')}).join('')}
  ${lens(347,188,s.ch*45-90)}${lens(403,188,s.snd?80:-130)}${R(371,206,9,9,0,lit?'#d8252b':'#a58082')}
  ${many(6,i=>R(420,240+i*10,7,8.500,1,i===5?(lit?'#d8252b':'#a58082'):lit&&i>=4-s.ch?'#fff':'#b4b9bc'))}
  ${P('M330 304V262q0-14 14-14h26q14 0 14 14v8q0 10 10 10h12','#bcc1c4',1.500)}${R(338,258,30,9,4.500,'#c9cdcf')}${R(338,273,18,9,4.500,'#c9cdcf')}${many(4,i=>R(340+i*7,292,4,9,1,'#4b5053'))}
  ${R(34,275,72,16,8,'#dfe2e3')}${R(112,275,24,16,8,'#dfe2e3')}${many(9,i=>P(`M${148+i*5} 276V291`,'#bcc1c4',1.500))}
  ${R(234,294,44,14,3,'#4b5053')}${many(5,i=>P(`M${240+i*8} 294v14`,'#6d7376',1.200))}
  ${screw(28,28)}${screw(303,22)}${screw(26,262)}${screw(196,298)}${screw(330,24)}${screw(424,24)}${screw(326,310)}${screw(406,308)}`]},
 // Black: the screen inside a broken ring of light, a hook, a slash and an exclamation mark.
 F2:s=>{const lit=!s.off,glow=d=>(lit?P(d,'#fff',19,'opacity=".07" stroke-linecap="round"')+P(d,'#fff',13,'opacity=".16" stroke-linecap="round"'):'')+P(d,lit?'#fff':'#53585b',7,'stroke-linecap="round"');
  const scr=screen(50,50,240,216,s,40,3).replace(/<text [^>]*fill="#9dff8a"[^>]*>\d<\/text>/,`<g>${dots(s.ch+1,76,72,5,3.600,'#1b1c1d')}${dots(s.ch+1,76,72,5,2.100,'#fff')}</g>`);
  const screw=(x,y)=>C(x,y,3.600,'#4b5053')+P(`M${x-1.700} ${y}h3.400`,'#17191a',1);
  return [446,330,`${R(1,1,444,328,44,'#3a3e41','fill-opacity=".72" stroke="#7d8386" stroke-width="1.500"')}${R(9,9,428,312,37,'#1b1d1f')}
  ${P('M328 11V150H435M328 150V236q0 14 14 14H435M328 250V319M11 292H120q12 0 12 12V319','#34383b',1.500)}
  ${P('M340 160H424M340 166H424M340 172H424M340 178H408q8 0 8 8V240','#2b2f31',1.500)}
  ${scr}
  ${glow('M78 25H216')}${glow('M244 25H262Q315 25 315 78V96')}${glow('M315 124V238Q315 291 262 291H206')}${glow('M178 291H78Q25 291 25 238V170')}${glow('M25 142V78Q25 50 44 36')}
  ${glow('M392 74V52Q392 32 372 32T352 52V108Q352 128 372 128T392 110')}
  ${C(372,56,11.500,'#0b0c0d')}${C(372,56,11.500,'none','stroke="#53585b" stroke-width="1.500"')}${P('M372 50v-4','#c9cccd',2,`transform="rotate(${s.ch*45-90} 372 56)"`)}
  ${C(372,100,11.500,'#0b0c0d')}${C(372,100,11.500,'none','stroke="#53585b" stroke-width="1.500"')}${P('M372 94v-4','#c9cccd',2,`transform="rotate(${s.snd?80:-130} 372 100)"`)}
  ${glow('M352 226 400 178')}
  ${glow('M382 262V288')}${glow('M382 305V305.100')}
  ${C(420,28,4,lit?'#e5252a':'#5b2b2d')}
  ${R(341,264,20,30,3,'#2b2f31')}${R(403,264,20,14,3,'#2b2f31')}${many(4,i=>P(`M404 ${285+i*4}h18`,'#34383b',1.500))}
  ${screw(30,306)}${screw(340,20)}${screw(424,136)}${screw(340,308)}${screw(418,306)}`]}
});

// The first E2, F1 and F2, kept under other names: the next part redraws all three.
TV.E2first=TV.E2;TV.F1first=TV.F1;TV.F2first=TV.F2;
// Fourth round: E2, F1 and F2 again, from the makers' own pictures. One light from the upper left, tone on tone.
const DEFS=`<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<filter id="grain" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="1.700" numOctaves="1" seed="4" result="n"/><feColorMatrix in="n" values="0 0 0 0 .5  0 0 0 0 .5  0 0 0 0 .5  .7 0 0 0 -.26" result="g"/><feComposite in="g" in2="SourceAlpha" operator="in" result="h"/><feBlend in="SourceGraphic" in2="h" mode="soft-light" result="b"/><feTurbulence type="fractalNoise" baseFrequency="1.900" numOctaves="1" seed="9"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 .42 0 0 -.19"/><feComposite in2="SourceAlpha" operator="in" result="k"/><feMerge><feMergeNode in="b"/><feMergeNode in="k"/></feMerge></filter>
<filter id="s1" x="-60%" y="-60%" width="240%" height="240%"><feDropShadow dx="1.300" dy="2" stdDeviation="1.500" flood-opacity=".38"/></filter>
<filter id="s2" x="-90%" y="-90%" width="300%" height="300%"><feDropShadow dx="6" dy="8" stdDeviation="5.500" flood-opacity=".42"/></filter>
<filter id="s3" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="2.500" dy="5" stdDeviation="5" flood-opacity=".42"/></filter>
<filter id="b2" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2"/></filter>
<filter id="b8" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="7"/></filter>
<filter id="ts" x="-10%" y="-30%" width="120%" height="170%"><feDropShadow dx="0" dy="1" stdDeviation="3" flood-opacity=".7"/></filter>
${[['alu','#d2d4d5','#b4b7b9',.4,1],['tile','#e6e4e1','#d5d2cf',.5,1],['rim','#fbfaf9','#bdb9b6',.7,1],['face','#ebe9e6','#dedbd8',.6,1],['blk','#26282b','#0a0b0c',.7,1],
['clear','#ffffff','#dfe3e5',.4,1],['silver','#c9cccd','#a9adaf',.6,1],['pw','#f0f1f1','#e2e4e4',.5,1],['pg','#d9dbdc','#c8cbcc',.6,1],['disc','#fcfcfc','#e8eaea',.6,1],['mesh','#a6aaac','#8b8f91',.6,1],
['kf','#3d4043','#1d1f21',.5,1],['k1','#34363a','#292b2e',.5,1],['k2','#2c2e31','#232528',.5,1],['k3','#404347','#303236',.6,1]].map(([i,a,b,x,y])=>`<linearGradient id="${i}" x1="0" y1="0" x2="${x}" y2="${y}"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`).join('')}
<linearGradient id="plate" x1="0" y1="0" x2="1" y2=".85"><stop stop-color="#b3b7b9"/><stop offset=".22" stop-color="#eceeee"/><stop offset=".42" stop-color="#c3c7c9"/><stop offset=".68" stop-color="#a6abad"/><stop offset=".86" stop-color="#dfe2e2"/><stop offset="1" stop-color="#b3b7b9"/></linearGradient>
<linearGradient id="kplate" x1="0" y1="0" x2="1" y2=".85"><stop stop-color="#2b2d30"/><stop offset=".25" stop-color="#4b4e52"/><stop offset=".5" stop-color="#2a2c2f"/><stop offset=".8" stop-color="#3d4043"/><stop offset="1" stop-color="#26282b"/></linearGradient>
<linearGradient id="refl" x1="0" y1="0" x2=".55" y2="1"><stop stop-color="#fff" stop-opacity=".2"/><stop offset=".55" stop-color="#fff" stop-opacity=".03"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<radialGradient id="tv0" cx=".42" cy=".36" r=".8"><stop stop-color="#303534"/><stop offset="1" stop-color="#111414"/></radialGradient>
<radialGradient id="vig" r=".74"><stop offset=".66" stop-opacity="0"/><stop offset="1" stop-opacity=".5"/></radialGradient>
<pattern id="scan" width="3" height="3" patternUnits="userSpaceOnUse"><rect width="3" height="1.100" fill="#000" opacity=".2"/></pattern>
<pattern id="micro" width="3" height="3" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".75" fill="#fff" opacity=".75"/><circle cx="1.500" cy="1.600" r=".6" fill="#7f8588" opacity=".5"/></pattern>
<pattern id="kmicro" width="3" height="3" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".7" fill="#fff" opacity=".13"/><circle cx="1.500" cy="1.600" r=".7" fill="#000" opacity=".45"/></pattern>
<pattern id="brush" width="4" height="2" patternUnits="userSpaceOnUse"><rect width="4" height=".7" fill="#fff" opacity=".5"/><rect y="1" width="4" height=".6" fill="#6b7174" opacity=".16"/></pattern>
</defs></svg>`;
document.body.insertAdjacentHTML('afterbegin',DEFS);
const L=(d,dark,light,w=.9)=>P(d,light,w,'transform="translate(.7 .9)"')+P(d,dark,w);                    // a groove
const rr=(x,y,w,h,r)=>`M${x+r} ${y}H${x+w-r}A${r} ${r} 0 0 1 ${x+w} ${y+r}V${y+h-r}A${r} ${r} 0 0 1 ${x+w-r} ${y+h}H${x+r}A${r} ${r} 0 0 1 ${x} ${y+h-r}V${y+r}A${r} ${r} 0 0 1 ${x+r} ${y}Z`;
const ci=(x,y,r)=>`M${x-r} ${y}a${r} ${r} 0 1 0 ${2*r} 0a${r} ${r} 0 1 0 ${-2*r} 0`;
const LET={m:'00000 00000 11010 10101 10101 10101 10101',b:'10000 10000 10110 11001 10001 10001 11110',r:'00000 00000 10110 11001 10000 10000 10000',d:'00001 00001 01101 10011 10001 10001 01111'};
const mark=(x,y,g,f)=>[...'mbrd'].map((c,n)=>LET[c].split(' ').map((row,j)=>[...row].map((v,i)=>v==='1'?R((x+(n*6+i)*g).toFixed(2),(y+j*g).toFixed(2),(g*.82).toFixed(2),(g*.82).toFixed(2),.2,f):'').join('')).join('')).join('');
const round=(x,y,w,h,b,r)=>`M${x+r} ${y}Q${x+w/2} ${y-b*2} ${x+w-r} ${y}A${r} ${r} 0 0 1 ${x+w} ${y+r}Q${x+w+b*2} ${y+h/2} ${x+w} ${y+h-r}A${r} ${r} 0 0 1 ${x+w-r} ${y+h}Q${x+w/2} ${y+h+b*2} ${x+r} ${y+h}A${r} ${r} 0 0 1 ${x} ${y+h-r}Q${x-b*2} ${y+h/2} ${x} ${y+r}A${r} ${r} 0 0 1 ${x+r} ${y}Z`;
// The tube: a gentle curve, fine lines, plain type.
function tube(x,y,w,h,s,r,num,pad=20){
 const c=CH[s.ch],id='t'+(++uid),p=round(x,y,w,h,2,r),box=(f,e='')=>R(x-4,y-4,w+8,h+8,0,f,e);
 const bars=['#c9c9c9','#c5bd2e','#2cb9bd','#33b04a','#b53fb0','#c03a35','#3148b8'].map((f,i)=>R(x-4+i*(w+8)/7,y-4,(w+8)/7+1,h+8,0,f)).join('')+R(x-4,y+h/2-24,w+8,48,0,'#111');
 const pic=c.img?`<image href="${c.img}" x="${x-4}" y="${y-4}" width="${w+8}" height="${h+8}" preserveAspectRatio="xMidYMid slice"/>`:bars;
 return `<defs><clipPath id="${id}"><path d="${p}"/></clipPath></defs><g class="glass" clip-path="url(#${id})">${box('url(#tv0)')}
 ${s.off?'':`<g class="pic clean" style="transform-origin:${x+w/2}px ${y+h/2}px">${pic}${c.big?`<text filter="url(#ts)" x="${c.img?x+pad:x+w/2}" y="${c.img?y+h-pad-2:y+h/2+9}" text-anchor="${c.img?'start':'middle'}" fill="#fff" font-family="${c.serif?'Vollkorn':'Geist'}" font-weight="600" font-size="${c.serif?42:26}">${c.big}</text>`:''}
 <g filter="url(#ts)">${num(s.ch+1,x+pad,y+pad)}</g>${c.k==='Sponsor'?`<text filter="url(#ts)" x="${x+w-pad}" y="${y+pad+11}" text-anchor="end" fill="#fff" font-family="Geist" font-weight="500" font-size="12.500">Sponsor</text>`:''}${box('url(#scan)')}</g>`}
 ${box('url(#vig)')}<path d="M${x-4} ${y-4}H${x+w*.62}L${x+w*.3} ${y+h+4}H${x-4}Z" fill="url(#refl)"/></g>${P(p,'#fff',.8,'opacity=".13"')}`}
const thin=(n,x,y)=>`<text x="${x}" y="${y+17}" fill="#fff" font-family="Geist" font-weight="300" font-size="24">${n}</text>`;
const pix=(n,x,y)=>DOT[n].split(' ').map((row,j)=>[...row].map((v,i)=>v==='1'?R(x+i*3.2,y+j*3.2,2.7,2.7,.3,'#fff'):'').join('')).join('');
Object.assign(TV,{
 // Metal slab, a black well, flush tiles. The screen is simply the biggest tile. One orange, one blue-black.
 E2:s=>{const u=41,o=9,lit=!s.off,x=c=>o+c*u,mid=(c,w=1)=>o+(c+w/2)*u,ink='#2a2c2e';
  const t=(c,r,w=1,h=1)=>R(x(c)+.9,x(r)+.9,w*u-1.8,h*u-1.8,2.2,'url(#tile)')+P(`M${x(c)+1.5} ${x(r)+h*u-3}V${x(r)+1.5}H${x(c)+w*u-3}`,'#fff',.8,'opacity=".75"')+P(`M${x(c)+3} ${x(r)+h*u-1.3}H${x(c)+w*u-1.3}V${x(r)+3}`,'#8f8b88',.7,'opacity=".6"');
  const key=(cx,r,g)=>{const cy=mid(r);return C(cx,cy,14.4,'#cbc8c5','filter="url(#s1)"')+C(cx,cy,14.4,'url(#rim)')+C(cx,cy,12.9,'url(#face)')+`<g transform="translate(${cx} ${cy})">${g}</g>`};
  const ln=(d,c=ink)=>P(d,c,1,'stroke-linecap="round" stroke-linejoin="round"'),num=i=>`<text y="6.200" text-anchor="middle" font-family="Geist" font-weight="${i===s.ch&&lit?400:200}" font-size="17.500" fill="${i===s.ch&&lit?'#f0501a':ink}">${i+1}</text>`;
  const knob=(r,c1,c2,a)=>{const cx=mid(8,2),cy=mid(r,2);return t(8,r,2,2)+L(ci(cx,cy,26),'#a29e9b','#fff',.8)+C(cx,cy,14.5,'#c9c6c3','filter="url(#s2)"')+C(cx,cy,14.5,'url(#rim)')+C(cx,cy,14,'none','stroke="#8f8b88" stroke-width="1" stroke-dasharray=".7 .9" opacity=".55"')+C(cx-.8,cy-1.2,11.6,'#efedeb')+C(cx-.8,cy-1.2,10.6,c2)+C(cx-1.1,cy-1.6,9.7,c1)+`<g transform="rotate(${a} ${cx-1} ${cy-1.5})">${C(cx-1,cy-8.300,1.150,'#fff','opacity=".85"')}</g>`};
  const hx=mid(8,2),hy=mid(0,2);
  return [428,330,`<g filter="url(#s3)">${R(0,0,428,330,8,'#aeb1b3')}</g>${R(0,0,428,330,8,'url(#alu)','filter="url(#grain)"')}${R(.8,.8,426.4,328.4,7.4,'none','stroke="#fff" stroke-width="1" opacity=".55"')}${P('M8 329.300H420','#73777a',1,'opacity=".6"')}
  ${R(o-1.2,o-1.2,10*u+2.4,7*u+2.4,3.4,'#121415')}${P(`M${o} ${o+7*u+1.8}H${o+10*u}`,'#fff',.9,'opacity=".6"')}
  ${R(o+.9,o+.9,8*u-1.8,6*u-1.8,2.2,'url(#blk)')}${tube(o+13,o+12,8*u-26,6*u-24,s,13,thin,17)}
  ${t(8,0,2,2)}${Array.from({length:169},(_,i)=>{const a=i%13-6,b=(i/13|0)-6;return a*a+b*b<42?C((hx+a*4.7).toFixed(1),(hy+b*4.7+.6).toFixed(1),1.5,'#fff')+C((hx+a*4.7).toFixed(1),(hy+b*4.7).toFixed(1),1.4,'#25272a'):''}).join('')}
  ${knob(2,'#f2551f','#c23c0c',s.ch*50-100)}${knob(4,'#262f4e','#141a30',s.snd?70:-130)}
  ${many(5,i=>t(i,6)+key(mid(i),6,num(i)))}
  ${t(5,6)}${key(mid(5),6,ln('M5.500 0H-5.500M-1.800-3.800-5.600 0-1.800 3.800'))}${t(6,6)}${key(mid(6),6,ln('M-5.500 0H5.500M1.800-3.800 5.600 0 1.800 3.800'))}
  ${t(7,6)}${key(mid(7),6,ln('M-5-1.500v3M-2.500-3.500v7M0-5.500v11M2.500-2.500v5M5-1v2',s.snd?'#f0501a':ink))}
  ${t(8,6,2)}${key(mid(9),6,C(0,0,3.800,lit?'#f0501a':'#b5b1ae'))}
  <text x="11" y="318.500" font-family="Geist" font-weight="300" font-size="17" letter-spacing="-.2" fill="${ink}">TV–1</text>
  ${many(24,i=>P(`M${340+i*2.900} 309v5`,lit&&s.snd&&i<15?'#f0501a':'#6d7174',1))}${P('M375 304.500v14','#6d7174',.6)}${C(417.500,311.500,1.800,'#1a1c1d')}`]},
 // White, under clear plastic. The rings follow the screen; the light bar is the channel; one red square.
 F1:s=>{const lit=!s.off,dk='#a7adb0',id='f'+(++uid);
  const screw=(x,y)=>C(x+.7,y+.9,5.300,'#fff')+C(x,y,5.300,'#777d80')+C(x,y,4.400,'url(#rim)')+C(x,y,4.400,'none','stroke="#5d6366" stroke-width=".5"')+`<path d="M${x-2} ${y}h4M${x} ${y-2}v4" stroke="#4a4f52" stroke-width="1.100" transform="rotate(28 ${x} ${y})"/>`;
  const plate=(d,f,tex)=>`<path d="${d}" fill="${f}"/>`+(tex?`<path d="${d}" fill="url(#${tex})"/>`:'')+L(d,dk,'#fff',.8);
  const hole=(x,y,r=2.200)=>C(x+.5,y+.7,r,'#fff')+C(x,y,r,'#b4b9bb')+P(ci(x,y,r),'#8a9093',.6),pill=(x,y,w,h,r=h/2,f='url(#pw)')=>`<path d="${rr(x,y,w,h,r)}" fill="${f}"/>`+L(rr(x,y,w,h,r),dk,'#fff',.8);
  const a=(s.ch*45-90)*Math.PI/180,kx=400,ky=216;
  return [462,330,`${R(459,82,3,38,1.500,'#a9adaf')}${R(459,128,3,24,1.500,'#a9adaf')}<g filter="url(#s3)">${R(0,0,460,330,46,'#dfe3e5')}</g>${R(0,0,460,330,46,'url(#clear)')}${R(.6,.6,458.8,328.8,45.4,'none','stroke="#a8aeb1" stroke-width=".8"')}${R(3.200,3.200,453.6,323.6,43,'none','stroke="#cfd4d6" stroke-width="1"')}${R(5.500,5.500,449,319,41,'none','stroke="#fff" stroke-width="2"')}
  ${[[120,0],[340,0],[96,330],[372,330]].map(([x,y])=>R(x,y?321:.5,5,8.5,0,'#fff')+P(`M${x} ${y?321:.5}v8.500M${x+5} ${y?321:.5}v8.500`,'#c3c9cb',.5)).join('')}
  <defs><clipPath id="${id}"><path d="${rr(10,10,440,310,36)}"/></clipPath></defs><g clip-path="url(#${id})">${R(10,10,440,310,0,'url(#pw)')}
  ${plate('M10 10H128V120H10z','url(#pg)','brush')}${plate('M128 10H352V80H128z','url(#pw)')}${plate('M10 120H60V276H10z','url(#pw)','brush')}${plate('M352 10H450V160H352z','url(#pg)')}
  ${plate('M352 160H450V276H352z','url(#pw)')}${plate('M10 276H146V320H10z','url(#pg)','micro')}${plate('M146 276H300V320H146z','url(#pg)')}${plate('M300 276H450V320H300z','url(#pw)','brush')}
  <path d="${rr(14,14,334,258,76)}" fill="url(#plate)"/>${L(rr(14,14,334,258,76),dk,'#fff')}
  ${many(8,i=>P(rr(16.500+i*2.300,16.500+i*2.300,329-i*4.600,253-i*4.600,73.500-i*2.300),'#6f7578',.75,'opacity=".55"')+P(rr(17.400+i*2.300,17.600+i*2.300,329-i*4.600,253-i*4.600,73.500-i*2.300),'#fff',.8,'opacity=".7"'))}
  <path d="${rr(34,34,294,218,56)}" fill="#e6e9ea" filter="url(#s3)"/><path d="${rr(34,34,294,218,56)}" fill="url(#clear)"/>${P(rr(35,35,292,216,55),'#fff',1.500)}${P(rr(37.500,37.500,287,211,52.500),'#b9bfc2',.8,'opacity=".8"')}
  <path d="${rr(40,40,282,206,50)}" fill="url(#silver)" filter="url(#grain)"/>${P(rr(40,40,282,206,50),'#6d7376',.8)}${P(rr(41,41,280,204,49),'#fff',.8,'opacity=".7"')}
  <path d="${rr(47,47,268,192,43)}" fill="#060707"/>${tube(54,54,254,178,s,36,pix,25)}
  ${C(262,24,11.500,'#e9ebeb')}${L(ci(262,24,11.500),dk,'#fff',.8)}${C(262,24,4.800,'#8a9093')}${C(262,24,4.200,lit?'#fff3df':'#d3d6d7')}${C(261,23,1.600,lit?'#ffc98a':'#eceeee')}
  ${pill(362,34,54,108,9,'url(#pw)')}${[63,113].map(y=>C(389.500,y+1,20,'#fff')+C(389.500,y,20,'url(#mesh)')+C(389.500,y,20,'url(#micro)','opacity=".55"')+P(ci(389.500,y,20),'#71777a',.8)).join('')}
  ${R(427,33.500,14,94,1,'#8a9093')}${many(6,i=>R(428,34.500+i*15.400,12,14.500,.4,i===5?(lit?'#b3141d':'#8e5a5c'):lit&&4-i===s.ch?'#fff':'#c6cacc'))}
  ${lit?R(426,33+(4-s.ch)*15.400,16,17,2,'#fff','filter="url(#b2)" opacity=".8"')+R(428,34.500+(4-s.ch)*15.400,12,14.500,.4,'#fff'):''}
  ${C(kx,ky,41,'url(#pg)')}${L(ci(kx,ky,41),dk,'#fff',.8)}${P(`M${kx-38} ${ky}A38 38 0 0 0 ${kx+38} ${ky}`,'#fff',1)}${P(`M${kx-39} ${ky}A39 39 0 0 0 ${kx+39} ${ky}`,'#9aa0a3',.7)}
  ${C(kx,ky,33,'#dfe2e3','filter="url(#s1)"')}${C(kx,ky,33,'url(#disc)')}${P(ci(kx,ky,32.500),'#fff',.9)}${L(`M${kx+12*Math.cos(a)} ${ky+12*Math.sin(a)}L${kx+30*Math.cos(a)} ${ky+30*Math.sin(a)}`,'#5f6568','#fff',1.300)}${C(kx,ky,4.500,'#c3c8ca')}${P(ci(kx,ky,4.500),dk,.6)}
  ${pill(28,291,46,15)}${hole(92,298.500)}${hole(103,298.500)}
  ${pill(160,290,40,17,5)}${pill(230,290,36,17,5)}${pill(272,290,17,17,5)}
  ${mark(368,294,1.900,'#5b6164')}
  ${hole(22,150)}${hole(22,162)}${hole(440,146)}${hole(364,264)}
  </g>${P(rr(10,10,440,310,36),'#989ea1',.8)}
  ${screw(29,29)}${screw(333,29)}${screw(29,257)}${screw(333,257)}${screw(215,298.500)}${screw(437,304)}`]},
 // Charcoal on charcoal. One line of light runs round the screen and stops where the dial starts.
 F2:s=>{const lit=!s.off,dk='#0e0f10',hi='#5b5f64',id='f'+(++uid);
  const screw=(x,y)=>C(x,y,5,'#0c0d0e')+C(x,y,4.200,'#393c40')+C(x-.4,y-.5,3.300,'#4a4e52')+`<path d="M${x-1.800} ${y}h3.600M${x} ${y-1.800}v3.600" stroke="#121314" stroke-width="1.100" transform="rotate(28 ${x} ${y})"/>`;
  const G=(d,w=.9)=>P(d,hi,w,'transform="translate(.7 .9)" opacity=".75"')+P(d,dk,w),plate=(d,f,tex)=>`<path d="${d}" fill="url(#${f})"/>`+(tex?`<path d="${d}" fill="url(#${tex})"/>`:'')+G(d,.9);
  const a=(s.ch*45-90)*Math.PI/180,kx=402,ky=86,ring='M342 178V194A66 66 0 0 1 276 260H86A66 66 0 0 1 20 194V88A66 66 0 0 1 86 22H276A66 66 0 0 1 329 48';
  return [462,330,`${R(459,82,3,38,1.500,'#1b1d1f')}${R(459,128,3,24,1.500,'#1b1d1f')}<g filter="url(#s3)">${R(0,0,460,330,46,'#232528')}</g>${R(0,0,460,330,46,'url(#kf)')}${R(.7,.7,458.6,328.6,45.300,'none','stroke="#6b7075" stroke-width="1" opacity=".8"')}${R(5,5,450,320,41,'none','stroke="#000" stroke-width="1.200" opacity=".5"')}${R(6.200,6.200,447.600,317.600,40,'none','stroke="#777c81" stroke-width=".7" opacity=".5"')}
  <defs><clipPath id="${id}"><path d="${rr(10,10,440,310,36)}"/></clipPath></defs><g clip-path="url(#${id})">${R(10,10,440,310,0,'url(#k2)')}
  ${plate('M10 10H182V140H10z','k1','kmicro')}${plate('M182 10H352V140H182z','k2')}${plate('M10 140H182V276H10z','k2')}${plate('M182 140H352V276H182z','k1','kmicro')}
  ${plate('M352 10H450V160H352z','k1')}${plate('M352 160H450V276H352z','k2')}${plate('M10 276H190V320H10z','k2')}${plate('M190 276H330L346 292V320H190z','k3','kmicro')}${plate('M330 276H450V320H346V292z','k1')}
  <path d="${rr(29,31,304,220,57)}" fill="url(#kplate)"/>${many(7,i=>P(rr(30+i*2.200,32+i*2.200,302-i*4.400,218-i*4.400,56-i*2.200),'#0b0c0d',.9,'opacity=".7"')+P(rr(30.900+i*2.200,33.100+i*2.200,302-i*4.400,218-i*4.400,56-i*2.200),'#8a8f94',.6,'opacity=".5"'))}
  ${P(ring,'#101112',7.600,'stroke-linecap="round"')}${lit?P(ring,'#fff',20,'opacity=".42" filter="url(#b8)"')+P(ring,'#fff',8.500,'opacity=".8" filter="url(#b2)" stroke-linecap="round"')+P(ring,'#fff',5.800,'stroke-linecap="round"'):P(ring,'#5c6064',6,'stroke-linecap="round"')+P(ring,'#7b8084',1.500,'stroke-linecap="round" opacity=".5"')}
  <path d="${rr(46,48,270,186,41)}" fill="#050606" filter="url(#s3)"/>${P(rr(46,48,270,186,41),'#6b7075',.9,'opacity=".8"')}${tube(53,55,256,172,s,34,pix,24)}
  ${C(kx,ky,43,'url(#kplate)')}${G(ci(kx,ky,43))}${many(12,i=>P(ci(kx,ky,41-i*2.150),'#0b0c0d',.9,'opacity=".7"')+P(ci(kx+.4,ky+.5,40.200-i*2.150),'#8a8f94',.55,'opacity=".42"'))}${C(kx,ky,14.500,'url(#k3)')}${G(ci(kx,ky,14.500))}
  ${P(`M${kx+15*Math.cos(a)} ${ky+15*Math.sin(a)}L${kx+42*Math.cos(a)} ${ky+42*Math.sin(a)}`,'#0b0c0d',2.600)}${P(`M${kx+15*Math.cos(a)} ${ky+15*Math.sin(a)}L${kx+42*Math.cos(a)} ${ky+42*Math.sin(a)}`,lit?'#dfe2e4':'#6a6f73',1)}
  ${R(353,161,11.500,11.500,.4,lit?'#b3141d':'#4e2b2d')}
  ${C(383,220,21,'#17191b','filter="url(#s1)"')}${C(383,220,21,'url(#k3)')}${P(ci(383,220,20.500),'#7c8186',.7,'opacity=".7"')}<g transform="rotate(${s.snd?60:-130} 383 220)">${C(383,206.500,1.900,'#0b0c0d')}${C(383,206.200,1.300,'#9ba0a4')}</g>
  ${many(33,i=>C(420+(i%3)*8,182+(i/3|0)*8,2.100,'#0a0b0c')+C(420.300+(i%3)*8,183.500+(i/3|0)*8,1,'#555a5e','opacity=".5"'))}
  ${mark(28,294,1.900,'#9ba0a4')}
  <path d="${rr(214,291,42,15,7.500)}" fill="url(#k2)"/>${G(rr(214,291,42,15,7.500))}${C(300,298.500,3,'#0b0c0d')}${C(311,298.500,3,'#0b0c0d')}${R(372,290,38,17,4,'url(#k3)')}${G(rr(372,290,38,17,4))}
  </g>${P(rr(10,10,440,310,36),'#0a0b0c',1.200)}
  ${screw(28,28)}${screw(28,257)}${screw(441,29).replace(/^/,'')}${screw(270,298.500)}${screw(436,303)}${screw(364,264)}`]}
});
// E3: a nearly square TV of folded, painted sheet metal on a bent wire stand. The channel is one big slider.
const PAINT={o:['#fb6c30','#e64d17','#ff9d6e','#9c300a','#c43f10'],b:['#2f86dd','#1764b4','#7fb8f2','#0c3a6d','#14569b']};
document.body.insertAdjacentHTML('afterbegin',`<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${Object.entries(PAINT).map(([k,c])=>`<linearGradient id="pt${k}" x1="0" y1="0" x2=".35" y2="1"><stop stop-color="${c[0]}"/><stop offset="1" stop-color="${c[1]}"/></linearGradient>`).join('')}
<filter id="paint" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="1.900" numOctaves="1" seed="9"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 .22 0 0 -.09"/><feComposite in2="SourceAlpha" operator="in" result="k"/><feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="k"/></feMerge></filter><linearGradient id="wire" gradientUnits="userSpaceOnUse" x1="0" y1="319" x2="0" y2="328"><stop stop-color="#8d9295"/><stop offset=".3" stop-color="#fafbfb"/><stop offset=".55" stop-color="#9ba0a3"/><stop offset="1" stop-color="#3f4447"/></linearGradient>
<linearGradient id="roll" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#0c0d0e"/><stop offset=".4" stop-color="#4b4f53"/><stop offset="1" stop-color="#0a0b0c"/></linearGradient>
<linearGradient id="cap" x1="0" y1="0" x2="1" y2=".25"><stop stop-color="#fff"/><stop offset=".45" stop-color="#eeedeb"/><stop offset="1" stop-color="#c9c6c3"/></linearGradient></defs></svg>`);
const E3=k=>s=>{const lit=!s.off,[,,hi,lo,mid]=PAINT[k],W=334,ink='#fff';
 const sheet=(x,y,w,h,r)=>`<path d="${rr(x,y,w,h,r)}" fill="url(#pt${k})" filter="url(#paint)"/>`+P(rr(x+.6,y+.6,w-1.2,h-1.2,r-.6),hi,.9,'opacity=".75"')+P(`M${x+r} ${y+h-.5}H${x+w-r}A${r} ${r} 0 0 0 ${x+w-.5} ${y+h-r}V${y+r}`,lo,.9,'opacity=".55"');
 const bolt=(x,y)=>C(x+.8,y+1.3,4.300,lo,'opacity=".55"')+C(x,y,4,'#0e0f10')+P(`M${x-3.300} ${y-1.500}A3.600 3.600 0 0 1 ${x+1.500} ${y-3.300}`,'#7b8084',.8)+C(x,y,1.500,'#000')+P(ci(x,y,1.600),'#44484b',.5);
 const fx=i=>38+i*36,sx=fx(s.ch),fy=289,tx=291;
 return [W,330,`<path d="M50 306 40 318Q36 323.500 43 323.500H283Q290 323.500 286 318L276 306" fill="none" stroke="#2b2e30" stroke-width="6.500" opacity=".28" transform="translate(3 3)" filter="url(#b2)"/>
  <path d="M50 304 40.500 317.500Q37 323.500 43 323.500H283Q289 323.500 285.500 317.500L276 304" fill="none" stroke="url(#wire)" stroke-width="5.500" stroke-linejoin="round"/>
  ${R(322,84,10.500,40,2.500,'url(#roll)')}${many(18,i=>P(`M326 ${86+i*2.150}h6.500`,'#000',.9,'opacity=".6"'))}
  <g filter="url(#s3)">${R(0,0,326,310,9,mid)}</g>${R(0,0,326,310,9,mid)}${R(1.500,1.500,323,307,8,'#101112')}
  ${[34,96,158,220].map(y=>R(0,y,3,26,1,mid)+R(323,y,3,26,1,mid)).join('')}${[38,100,162,224].map(x=>R(x,0,40,3,1,mid)+R(x,307,40,3,1,mid)).join('')}
  ${sheet(3,3,320,304,11)}
  <path d="${rr(18,17,290,232,27)}" fill="${lo}" opacity=".5"/>${P(rr(18.500,18,289,231.500,26.500),hi,1.100,'opacity=".9"')}
  <path d="${rr(19,17.500,288,230.500,26)}" fill="url(#blk)"/>${P(rr(20.500,19,285,227.500,24.500),'#fff',.7,'opacity=".14"')}
  ${tube(28,26,270,213,s,19,thin,18)}
  ${bolt(15,15)}${bolt(311,15)}${bolt(15,295)}${bolt(311,295)}
  ${many(5,i=>P(`M${fx(i)} 273v5`,ink,1,'opacity=".9"')+`<text x="${fx(i)}" y="268.500" text-anchor="middle" font-family="Geist" font-weight="${i===s.ch&&lit?600:300}" font-size="11.500" fill="${ink}">${i+1}</text>`)}
  ${R(31,fy-3,158,6,3,lo)}${R(31.500,fy-2.500,157,4.800,2.400,'#0b0c0d')}${P(`M34 ${fy+3.300}H186`,hi,.9,'opacity=".8"')}
  ${R(sx-8.500,fy-12,17,24,2.500,'#c9c6c3','filter="url(#s2)"')}${R(sx-8.500,fy-12,17,24,2.500,'url(#cap)')}${R(sx-8,fy-11.500,16,23,2,'none','stroke="#fff" stroke-width=".8"')}${P(`M${sx} ${fy-11}v22`,'#1b1d1f',1.300)}${P(`M${sx-4.500} ${fy-9}v18M${sx+4.500} ${fy-9}v18`,'#a9a5a2',.7)}
  ${many(40,i=>{const x=212+(i%8)*6.400,y=269+(i/8|0)*6.400;return C(x+.4,y+.7,2,hi,'opacity=".75"')+C(x,y,1.900,'#0e0f10')})}
  ${C(tx,267,1.700,lo)}${C(tx,267,1.300,lit?'#fff':'#3a3d40')}${lit?C(tx,267,3.200,'#fff','filter="url(#b2)" opacity=".7"'):''}
  ${C(tx+.6,fy+1,8.200,lo,'opacity=".6"')}${C(tx,fy,7.800,'#8f9497')}${C(tx,fy,7.300,'url(#rim)')}${C(tx,fy,4,'#17191a')}
  <g transform="rotate(${lit?0:180} ${tx} ${fy})"><path d="M${tx-1.700} ${fy}L${tx-2.700} ${fy-11}a2.700 2.700 0 0 1 5.400 0L${tx+1.700} ${fy}z" fill="#d3d6d8" stroke="#6b7073" stroke-width=".6" ${lit?'filter="url(#s1)"':''}/><path d="M${tx-.8} ${fy-2}L${tx-1.300} ${fy-11}" stroke="#fff" stroke-width="1"/></g>`]};
TV.E3=E3('o');TV.E3b=E3('b');
