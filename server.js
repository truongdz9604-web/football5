const http=require('http'),fs=require('fs'),path=require('path'),{WebSocketServer}=require('ws');
const W=1000,H=600,GOAL=180,PR=18,BR=9,SPEED=4.2,KICK=11,MATCH=180,TN=['Vàng','Xanh'];
const FOUL_SPEED=3.4; // va chạm mạnh hơn mức này (không tranh bóng) = phạm lỗi
const ROLES=['GK','DEF','CB','MID','FWD'];
const HOME={GK:[.04,.5],DEF:[.2,.28],CB:[.2,.72],MID:[.36,.5],FWD:[.46,.5]};
const cl=(v,a,b)=>Math.max(a,Math.min(b,v)),c1=v=>cl(+v||0,-1,1),dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const adv=(x,t)=>t?-x:x; // tiến độ theo hướng tấn công (đội 0 tấn công +x, đội 1 tấn công -x)
const rnd=a=>a.map(x=>[Math.random(),x]).sort((a,b)=>a[0]-b[0]).map(x=>x[1]);
const server=http.createServer((q,r)=>{r.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});r.end(fs.readFileSync(path.join(__dirname,'index.html')))});
const wss=new WebSocketServer({server});
let players=[],ball={x:W/2,y:H/2,vx:0,vy:0},score=[0,0],time=MATCH,phase='lobby',pause=0,nextId=1,lastTeam=-1,tick=0;
let lastTouch=null,offs=null,set=null,foulCd=0;

const home=p=>{const[h,v]=HOME[p.role];return[p.team?W-h*W:h*W,v*H]};
function resetPos(){ball={x:W/2,y:H/2,vx:0,vy:0};lastTouch=null;offs=null;set=null;for(const p of players){[p.x,p.y]=home(p);p.vx=p.vy=0;p.cd=0}}
function roster(){
  const base={t:'roster',phase,players:players.map(p=>({id:p.id,name:p.name,team:p.team,role:p.role,bot:!!p.bot}))};
  for(const p of players)if(p.ws&&p.ws.readyState===1)p.ws.send(JSON.stringify({...base,you:p.id}));
}
function start(){
  for(const team of[0,1]){
    const mine=players.filter(p=>p.team===team);
    while(mine.length<5){const b={id:nextId++,name:'Bot',team,bot:true,in:{x:0,y:0,k:0}};players.push(b);mine.push(b)}
    rnd(ROLES).forEach((r,i)=>mine[i].role=r);
  }
  players.sort((a,b)=>a.team-b.team);
  score=[0,0];time=MATCH;phase='play';resetPos();roster();
}
function backToLobby(){players=players.filter(p=>!p.bot);players.forEach(p=>p.role=null);phase='lobby';set=null;roster()}

wss.on('connection',ws=>{
  let me=null;
  ws.on('message',d=>{
    let m;try{m=JSON.parse(d)}catch{return}
    if(m.t==='join'&&!me){
      const name=String(m.name||'Cầu thủ').slice(0,12);
      if(phase==='lobby'){
        const c=[0,1].map(t=>players.filter(p=>p.team===t).length);
        if(c[0]>=5&&c[1]>=5)return ws.send(JSON.stringify({t:'full'}));
        me={id:nextId++,name,team:c[0]<=c[1]?0:1,ws,in:{x:0,y:0,k:0},role:null};players.push(me);
      }else{
        const hc=[0,1].map(t=>players.filter(p=>p.team===t&&!p.bot).length);
        const cand=players.filter(p=>p.bot).sort((a,b)=>hc[a.team]-hc[b.team])[0];
        if(!cand)return ws.send(JSON.stringify({t:'full'}));
        me=cand;me.bot=false;me.name=name;me.ws=ws;me.in={x:0,y:0,k:0};
      }
      roster();
    }else if(me&&m.t==='in')me.in={x:c1(m.x),y:c1(m.y),k:m.k?1:0};
    else if(me&&m.t==='start'&&phase==='lobby')start();
  });
  ws.on('close',()=>{
    if(!me)return;
    if(phase==='lobby')players=players.filter(p=>p!==me);else{me.bot=true;me.ws=null;me.name='Bot'}
    if(!players.some(p=>p.ws)){players=[];phase='lobby';set=null}
    roster();
  });
});

/* ===== LUẬT ===== */
// Hậu vệ cuối thứ 2 của đối phương (tính cả thủ môn) theo hướng tấn công của đội T
function oppLine(T){const a=players.filter(q=>q.team!==T).map(q=>adv(q.x,T)).sort((a,b)=>b-a);return a.length>1?a[1]:(a[0]||0)}
// Lúc chuyền/sút: ghi lại đồng đội đang ở vị trí việt vị
function computeOffs(k){
  const T=k.team,lim=Math.max(adv(ball.x,T),oppLine(T)),mid=adv(W/2,T);
  offs={team:T,ids:new Set(players.filter(q=>q.team===T&&q!==k&&adv(q.x,T)>lim&&adv(q.x,T)>mid).map(q=>q.id))};
}
// Chạm bóng. Trả true nếu bị thổi còi (việt vị)
function touch(p,kicked){
  if(offs&&offs.team===p.team&&offs.ids.has(p.id)){
    const o=players.filter(q=>q.team!==p.team).reduce((a,q)=>dist(q,p)<dist(a,p)?q:a);
    setPiece('Việt vị! Đá phạt',o.team,p.x,p.y,o);return true;
  }
  lastTouch=p;
  if(kicked)computeOffs(p);else offs=null;
  return false;
}
// Đặt bóng chết: ném biên, phạt góc, phát bóng, đá phạt
function setPiece(label,team,x,y,taker){
  x=cl(x,BR+2,W-BR-2);y=cl(y,BR+2,H-BR-2);
  ball={x,y,vx:0,vy:0};offs=null;lastTouch=null;
  taker=taker||players.filter(q=>q.team===team).reduce((a,q)=>dist(q,ball)<dist(a,ball)?q:a);
  const dx=W/2-x,dy=H/2-y,l=Math.hypot(dx,dy)||1,k=PR+BR+2;
  taker.x=cl(x+dx/l*k,PR,W-PR);taker.y=cl(y+dy/l*k,PR,H-PR);taker.vx=taker.vy=0;
  phase='set';set={taker:taker.id,team,t:0,label:label+' – Đội '+TN[team]};
}
function outCheck(){
  const lt=lastTouch?lastTouch.team:0;
  if(ball.x<0||ball.x>W){
    if(ball.y>H/2-GOAL/2&&ball.y<H/2+GOAL/2)return goal(ball.x>W?0:1);
    const D=ball.x<0?0:1; // đội bảo vệ đường biên ngang này
    if(lt===D)setPiece('Phạt góc',1-D,ball.x<0?0:W,ball.y<H/2?0:H);
    else setPiece('Phát bóng',D,D?W-70:70,H/2,players.find(q=>q.team===D&&q.role==='GK'));
  }else if(ball.y<0||ball.y>H)setPiece('Ném biên',1-lt,cl(ball.x,60,W-60),ball.y<0?0:H);
}
function goal(team){score[team]++;lastTeam=team;phase='goal';pause=150;offs=null}

/* ===== BOT ===== */
function bot(p){
  const T=p.team,dir=T?-1:1,goalX=T?0:W,[hx,hy]=home(p);
  if(phase==='set'&&set.taker===p.id){p.in={x:0,y:0,k:0};return}
  const d=dist(p,ball),play=phase==='play';
  const mates=players.filter(q=>q.team===T),opps=players.filter(q=>q.team!==T),field=mates.filter(q=>q.role!=='GK');
  const near=field.reduce((a,q)=>dist(q,ball)<dist(a,ball)?q:a);
  const lim=Math.max(adv(ball.x,T),oppLine(T));
  let tx=hx,ty=hy,k=0,a=null;
  if(p.role==='GK'){
    ty=cl(ball.y,H/2-GOAL/2,H/2+GOAL/2);
    if(play&&d<70){tx=ball.x;ty=ball.y;k=1;a={x:dir,y:(ball.y-H/2)/H,s:KICK}}
  }else if(near===p&&play){
    const gx=goalX-ball.x,gy=H/2-ball.y,gl=Math.hypot(gx,gy)||1;
    tx=ball.x-gx/gl*(PR+BR-3);ty=ball.y-gy/gl*(PR+BR-3);
    if(d<PR+BR+10){
      const pressed=opps.some(q=>dist(q,p)<65);
      const toGoal=s=>{const ax=goalX-p.x,ay=H/2-p.y,l=Math.hypot(ax,ay)||1;return{x:ax/l,y:ay/l,s}};
      if(Math.abs(goalX-p.x)<330){ // sút vào góc xa
        const ax=goalX-p.x,ay=(H/2+(ball.y>H/2?-45:45))-p.y,l=Math.hypot(ax,ay)||1;a={x:ax/l,y:ay/l,s:KICK+1};
      }else{
        // bị ép: chuyền cho đồng đội hợp lệ (không việt vị, không bị kèm); không có thì phá bóng lên
        const c=pressed&&field.filter(q=>q!==p&&adv(q.x,T)<=lim&&adv(q.x,T)>adv(p.x,T)-90&&dist(q,p)<460&&dist(q,p)>70&&!opps.some(o=>dist(o,q)<45))
          .sort((u,v)=>adv(v.x,T)-adv(u.x,T))[0];
        if(c){const l=dist(c,p);a={x:(c.x-p.x)/l,y:(c.y-p.y)/l,s:cl(l/62,5,12)}}
        else{
          a=toGoal(pressed?9:6.5);
          if(pressed){ // đá lệch sang phía không có người kèm
            const o=opps.reduce((u,v)=>dist(v,p)<dist(u,p)?v:u),ox=o.x-p.x,oy=o.y-p.y,side=(a.x*oy-a.y*ox)>0?-1:1;
            const bx=a.x-a.y*side*1.1,by=a.y+a.x*side*1.1,l=Math.hypot(bx,by)||1;a={x:bx/l,y:by/l,s:9};
            if(Math.random()>.5)a=null;
          }
        } // tranh chấp: đá lệch nhịp để không giằng co mãi
      }
      k=a?1:0;
    }
  }else{
    tx=hx+(ball.x-hx)*.25;ty=hy+(ball.y-hy)*.2;
    if(adv(tx,T)>lim-10)tx=(lim-10)*dir; // đứng sau tuyến việt vị
  }
  const ex=tx-p.x,ey=ty-p.y,l=Math.hypot(ex,ey);let sc=Math.min(1,l/30);
  if(near===p&&d<70)sc*=.6; // áp sát chậm lại để không phạm lỗi
  p.in=l>4?{x:ex/l*sc,y:ey/l*sc,k,a}:{x:0,y:0,k,a};
}

/* ===== VẬT LÝ ===== */
function movePlayers(){
  for(const p of players){
    if(p.bot)bot(p);
    const i=p.in,s=SPEED*(p.bot?.8:1),l=Math.hypot(i.x,i.y),f=l>1?1/l:1;
    p.vx+=(i.x*f*s-p.vx)*.25;p.vy+=(i.y*f*s-p.vy)*.25;
    p.x=cl(p.x+p.vx,PR,W-PR);p.y=cl(p.y+p.vy,PR,H-PR);
    if(p.cd>0)p.cd--;
  }
}
function kicks(){
  for(const p of players){
    const i=p.in;if(!i.k||p.cd)continue;
    const dx=ball.x-p.x,dy=ball.y-p.y,d=Math.hypot(dx,dy)||1;
    if(d>=PR+BR+12)continue;
    if(touch(p,true))return;
    let ux=dx/d,uy=dy/d,s=KICK;
    if(i.a){ux=i.a.x;uy=i.a.y;s=i.a.s}
    else{const l=Math.hypot(i.x,i.y);if(l>.3){ux=i.x/l;uy=i.y/l}} // người chơi: sút theo hướng cần gạt
    ball.vx=ux*s+p.vx*.3;ball.vy=uy*s+p.vy*.3;p.cd=18+(p.bot?Math.random()*14|0:0);
  }
}
function pairs(){
  for(let a=0;a<players.length;a++)for(let b=a+1;b<players.length;b++){
    const A=players[a],B=players[b],dx=B.x-A.x,dy=B.y-A.y,d=Math.hypot(dx,dy)||1;
    if(d>=PR*2)continue;
    const nx=dx/d,ny=dy/d;
    if(phase==='play'&&A.team!==B.team&&!foulCd){
      const ua=A.vx*nx+A.vy*ny,ub=-(B.vx*nx+B.vy*ny),ag=ua>=ub?A:B,vi=ua>=ub?B:A;
      if(Math.max(ua,ub)>FOUL_SPEED&&dist(ag,ball)>=PR+BR+14){foulCd=30;setPiece('Phạm lỗi! Đá phạt',vi.team,vi.x,vi.y,vi);return}
    }
    const o=(PR*2-d)/2;A.x-=nx*o;A.y-=ny*o;B.x+=nx*o;B.y+=ny*o;
  }
}
function ballCollide(){
  for(const p of players){
    if(p.cd>0)continue; // vừa chạm/sút bóng: không va lại vào bóng
    const dx=ball.x-p.x,dy=ball.y-p.y,d=Math.hypot(dx,dy)||1,m=PR+BR;
    if(d>=m)continue;
    const nx=dx/d,ny=dy/d;ball.x=p.x+nx*m;ball.y=p.y+ny*m;
    const vn=(ball.vx-p.vx)*nx+(ball.vy-p.vy)*ny;
    if(vn<0){ball.vx-=1.5*vn*nx;ball.vy-=1.5*vn*ny}
    if(!p.cd&&touch(p,false))return;
  }
}
function ballMove(){ball.x+=ball.vx;ball.y+=ball.vy;ball.vx*=.985;ball.vy*=.985;outCheck()}
function setTick(){
  movePlayers();pairs();
  if(phase!=='set')return;
  for(const q of players)if(q.team!==set.team){ // đối phương phải lùi 90 px
    const dx=q.x-ball.x,dy=q.y-ball.y,d=Math.hypot(dx,dy)||1;
    if(d<90){q.x=cl(ball.x+dx/d*90,PR,W-PR);q.y=cl(ball.y+dy/d*90,PR,H-PR)}
  }
  set.t++;
  const t=players.find(q=>q.id===set.taker);
  const press=t&&!t.bot&&t.in.k&&dist(t,ball)<PR+BR+14;
  if(!t||press||(t.bot&&set.t>75)||set.t>600)takeSet(t,press);
}
function takeSet(t,human){
  if(t){
    const T=t.team;let ux=T?-1:1,uy=0,s=KICK*.9;
    if(human){const l=Math.hypot(t.in.x,t.in.y);if(l>.3){ux=t.in.x/l;uy=t.in.y/l}}
    else{
      const c=players.filter(q=>q.team===T&&q!==t&&q.role!=='GK'&&dist(q,t)>70&&dist(q,t)<520).sort((u,v)=>adv(v.x,T)-adv(u.x,T))[0];
      if(c){const l=Math.hypot(c.x-ball.x,c.y-ball.y)||1;ux=(c.x-ball.x)/l;uy=(c.y-ball.y)/l;s=cl(l/62,5,12)}else s=10;
    }
    ball.vx=ux*s;ball.vy=uy*s;t.cd=18;lastTouch=t;
  }
  offs=null;set=null;phase='play';
}

setInterval(()=>{
  tick++;if(foulCd>0)foulCd--;
  if(phase==='play'){
    movePlayers();kicks();
    if(phase==='play')pairs();
    if(phase==='play')ballCollide();
    if(phase==='play')ballMove();
    if(phase==='play'&&tick%60===0&&--time<=0){phase='end';pause=360}
  }else if(phase==='set')setTick();
  else if(phase==='goal'){ball.x+=ball.vx;ball.vx*=.9;if(--pause<=0){resetPos();phase='play'}}
  else if(phase==='end'){if(--pause<=0)backToLobby()}
  if(phase!=='lobby'&&tick%2===0){
    const m=JSON.stringify({t:'s',p:players.map(p=>[Math.round(p.x),Math.round(p.y)]),b:[Math.round(ball.x),Math.round(ball.y)],sc:score,tm:time,ph:phase,lt:lastTeam,
      ev:set?set.label:'',tk:set?players.findIndex(q=>q.id===set.taker):-1});
    for(const p of players)if(p.ws&&p.ws.readyState===1)p.ws.send(m);
  }
},1000/60);

server.listen(process.env.PORT||3000,()=>console.log('Chạy tại http://localhost:'+(process.env.PORT||3000)));
