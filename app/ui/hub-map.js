export const FN='font-family="Anek Latin"',INK='#1C1F23';
export const tx=(x,y,s,o={})=>`<text x="${(+x).toFixed(1)}" y="${(+y).toFixed(1)}" ${FN} font-size="${o.s||12}" font-weight="${o.w||400}" fill="${o.c||'#586067'}"${o.a?` text-anchor="${o.a}"`:''}>${s}</text>`;
export const bd=(x,y,s,o={})=>tx(x,y,s,{w:600,c:INK,s:13,...o});
export const svg=(w,h,inner,bg)=>`<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block">${bg?`<rect width="${w}" height="${h}" fill="${bg}"/>`:''}${inner}</svg>`;
const BL={d:'#1D4F91',m:'#7FA8D6',l:'#A9C6E6',t:'#C3D9F0',s:'#EDF3FA'},AM='#A67A0F',AL='#DDBE77',RE='#BE3A2B',RL='#E2A399';
/* A. transit map */
export const transit=(W=820,H=462,bg=BL.s,o={})=>{const k=o.k||1,lw=7,y1=H*.24,y2=H*.455,y3=H*.79,cx=o.cx??W*.53,x0=o.x0??44,x1=W-x0,dg=y2-y1-40,r1=cx-(o.few?46:70),r2=cx+(o.few?34:56);const L=(d,c,x='')=>`<path d="${d}" fill="none" stroke="${c}" stroke-width="${lw}" stroke-linejoin="miter"${x}/>`;
 const ty=y1+dg,by=y3-84;let s='';const dim={b:bg==BL.t?'#8DB2DC':'#B3CCE8',a:AL,r:RL};
 const tick=(x,y,c)=>`<rect x="${x-2.5}" y="${y-12}" width="5" height="24" fill="${c}"/>`;const veh=(x,y,c,rot,solid)=>`<rect x="${x-8}" y="${y-8}" width="16" height="16" fill="${solid?c:'#fff'}" stroke="${solid?bg:c}" stroke-width="${solid?3:4}"${rot?` transform="rotate(45 ${x} ${y})"`:''}/>`;
 // Nakuru, two hours late
 const nx=Math.min(x0+92,r1-dg-16);s+=L(`M${cx} ${ty}H${r1}L${r1-dg} ${y1}H${nx}`,AM)+L(`M${nx} ${y1}H${x0}`,dim.a)+tick(x0,y1,AM)+veh(nx,y1,AM);
 const wx=x0+(cx-x0)*.74;s+=L(`M${x0} ${y2}H${wx}`,BL.d)+L(`M${wx} ${y2}H${cx}`,dim.b)+tick(x0,y2,BL.d)+veh(wx,y2,BL.d);
 const kx=r1-84;s+=L(`M${cx} ${by}H${r1}L${kx} ${y3}H${x0}`,RE)+tick(x0,y3,RE)+veh(r1-42,by+42,RE,1,1);
 const ux=y2-y1,m=[r2+ux*.52,y2-ux*.52];s+=L(`M${cx} ${y2}H${r2}L${m[0]} ${m[1]}`,BL.d)+L(`M${m[0]} ${m[1]}L${r2+ux} ${y1}H${x1}`,dim.b)+tick(x1,y1,BL.d)+veh(m[0],m[1],BL.d,1);
 s+=`<path d="M${cx} ${by}H${r2}L${r2+84} ${y3}H${x1}" fill="none" stroke="#7B8894" stroke-width="${lw}" stroke-dasharray="3 6"/>`+tick(x1,y3,'#7B8894');
 s+=`<rect x="${cx-11}" y="${ty-24}" width="22" height="${by-ty+48}" rx="11" fill="#fff" stroke="#17191C" stroke-width="4"/>`;
 const N=(x,y,n,c,a)=>bd(x,y-18,n,{s:14.5,a})+(c?tx(x,y+25,c,{s:12,a}):'');
 const f=o.few;s+=N(x0+14,y1,'Nakuru',f?'':'22 here')+N(x0+14,y2,'Westlands',f?'':'96 here')+N(x0+14,y3,'Kilimani',f?'':'38 here')+N(x1-14,y1,'Kasarani',f?'':'57 here','end')+N(x1-14,y3,'Mombasa',f?'':'9 here','end');
 s+=H<400?bd(cx,ty-52,'Embakasi',{s:16,a:'middle'})+tx(cx,ty-34,'214 here, 86% full',{s:12,a:'middle'}):bd(cx+24,(ty+by)/2+22,'Embakasi',{s:16})+tx(cx+24,(ty+by)/2+40,'214 here, 86% full',{s:12});
 const V=(x,y,a,b,c,an)=>bd(x,y,a,{s:12.5,a:an})+tx(x,y+16,b,{s:12,c:c||'#586067',w:c?600:400,a:an});
 s+=f?tx(nx+12,y1+26,'2 h late',{c:'#7F5C12',w:600,a:'middle'})+tx(wx,y2+26,'Due 5:50',{a:'middle'})+tx(r1-62,by+30,'1 missing',{c:'#A3241B',w:600,a:'end'}):V(nx+6,y1+25,'L-031, 14 parcels','2 h late','#7F5C12')+V(wx-8,y2+26,'B-214, 38 parcels','Due 5:50 pm','','end').replace(/$/,'')+V(r1-60,by+32,'B-212, 41 parcels','1 missing','#A3241B','end')+V(m[0]+22,m[1]+10,'B-215, 33 parcels','Due 6:05 pm')+V(r2+84+14,y3+25,'L-033, 62 parcels','Leaves 9 pm');
 return svg(W,H,s,bg)};
