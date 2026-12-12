// PUBG 3D ULTRA — сервер онлайна (команды 1/2/4 игрока против 100 ботов).
// Без зависимостей: только Node.js 18+.  Запуск: node server.js  (порт из PORT, по умолчанию 3000)
// Боты считаются на компьютере/телефоне ХОЗЯИНА комнаты (первый вошедший); сервер только пересылает сообщения.
const http=require("http"),fs=require("fs"),path=require("path"),crypto=require("crypto");
const PORT=process.env.PORT||3000;
// Промокоды для доната: переменная окружения PROMO="КОД1:60,КОД2:300,КОД3:600" (код = сколько UC). Каждый код одноразовый.
const CODES=Object.fromEntries((process.env.PROMO||"").split(",").filter(Boolean).map(x=>{const[c,u]=x.split(":");return[c.trim().toUpperCase(),+u||0];}));
const usedFile=path.join(__dirname,"used-codes.json");let used={};try{used=JSON.parse(fs.readFileSync(usedFile,"utf8"));}catch(e){}
const tries=new Map();
function redeem(code,ip){const n=(tries.get(ip)||0)+1;tries.set(ip,n);setTimeout(()=>tries.delete(ip),600000);if(n>20)return{ok:0,err:"Слишком много попыток, подожди"};
  code=String(code||"").trim().toUpperCase();if(!CODES[code])return{ok:0,err:"Неверный код"};if(used[code])return{ok:0,err:"Код уже использован"};
  used[code]=Date.now();try{fs.writeFileSync(usedFile,JSON.stringify(used));}catch(e){}return{ok:1,uc:CODES[code]};}
const srv=http.createServer((q,r)=>{
  if(q.url.startsWith("/redeem")){const u=new URL(q.url,"http://x");r.writeHead(200,{"Content-Type":"application/json","Access-Control-Allow-Origin":"*"});r.end(JSON.stringify(redeem(u.searchParams.get("code"),q.socket.remoteAddress)));return;}
  if(q.url==="/health"){r.writeHead(200);r.end("ok");return;}
  try{
    const html=fs.readFileSync(path.join(__dirname,"pubg3d (3).html"));
    r.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
    r.end(html);
  }catch(e){
    if(!r.headersSent)r.writeHead(404,{"Content-Type":"text/plain; charset=utf-8"});
    r.end("pubg3d (3).html не найден рядом с server.js");
  }
});
function wsSend(c,o){const p=Buffer.from(typeof o==="string"?o:JSON.stringify(o));let h;
  if(p.length<126)h=Buffer.from([129,p.length]);
  else if(p.length<65536){h=Buffer.alloc(4);h[0]=129;h[1]=126;h.writeUInt16BE(p.length,2);}
  else{h=Buffer.alloc(10);h[0]=129;h[1]=127;h.writeBigUInt64BE(BigInt(p.length),2);}
  try{c.sock.write(Buffer.concat([h,p]));}catch(e){}}
function parse(c){for(;;){const b=c.buf;if(b.length<2)return;
  let len=b[1]&127,off=2;const op=b[0]&15,masked=b[1]&128;
  if(len===126){if(b.length<4)return;len=b.readUInt16BE(2);off=4;}
  else if(len===127){if(b.length<10)return;len=Number(b.readBigUInt64BE(2));off=10;}
  if(len>2e6){c.sock.destroy();return;}
  const mo=masked?4:0;if(b.length<off+mo+len)return;
  let p=Buffer.from(b.slice(off+mo,off+mo+len));
  if(masked){const m=b.slice(off,off+4);for(let i=0;i<p.length;i++)p[i]^=m[i&3];}
  c.buf=b.slice(off+mo+len);
  if(op===8){c.sock.end();return;}
  if(op===9){c.sock.write(Buffer.concat([Buffer.from([138,Math.min(p.length,125)]),p.slice(0,125)]));continue;}
  if(op===1){try{onMsg(c,JSON.parse(p.toString()));}catch(e){}}}}
srv.on("upgrade",(req,sock)=>{
  const key=req.headers["sec-websocket-key"];if(!key){sock.destroy();return;}
  sock.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "+
    crypto.createHash("sha1").update(key+"258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64")+"\r\n\r\n");
  const c={sock,buf:Buffer.alloc(0),id:0,room:null,alive:false,name:"Player",skin:"std"};
  sock.on("data",d=>{c.buf=Buffer.concat([c.buf,d]);parse(c);});
  sock.on("close",()=>leave(c));sock.on("error",()=>leave(c));
});
const rooms=new Map();let rid=1,cid=1;
function getRoom(size){for(const r of rooms.values())if(r.st==="wait"&&r.size===size&&r.p.size<size)return r;
  const r={id:rid++,size,st:"wait",p:new Map(),host:0,al:0};rooms.set(r.id,r);return r;}
function bc(r,o,ex){const s=JSON.stringify(o);for(const c of r.p.values())if(c!==ex)wsSend(c,s);}
function lobby(r){bc(r,{t:"lobby",n:r.p.size,size:r.size,host:r.host,names:[...r.p.values()].map(c=>c.name)});}
function startRoom(r){r.st="play";r.al=r.p.size;for(const c of r.p.values())c.alive=true;
  bc(r,{t:"go",seed:(Math.random()*2147483647)|0,size:r.size,host:r.host,players:[...r.p.values()].map(c=>({id:c.id,name:c.name,skin:c.skin}))});}
function finish(r,win,reason){if(r.st!=="play")return;r.st="done";bc(r,{t:"end",win:win?1:0,reason:reason||""});}
function onMsg(c,m){
  if(m.t==="join"){if(c.room)return;const size=[1,2,4].includes(+m.size)?+m.size:1,r=getRoom(size);c.id=cid++;
    c.name=String(m.name||"Player").slice(0,14);c.skin=String(m.skin||"std").slice(0,10);
    r.p.set(c.id,c);c.room=r;if(!r.host)r.host=c.id;
    wsSend(c,{t:"hello",id:c.id});lobby(r);if(r.p.size>=r.size)startRoom(r);return;}
  const r=c.room;if(!r)return;
  if(m.t==="start"){if(r.st==="wait"&&c.id===r.host)startRoom(r);return;}
  if(r.st!=="play")return;
  if(c.id===r.host){
    if(m.t==="bots"){bc(r,{t:"bots",l:m.l,al:m.al},c);return;}
    if(m.t==="bs"){bc(r,{t:"bs",b:m.b},c);return;}
    if(m.t==="bk"){bc(r,{t:"bk",id:m.id,x:m.x,z:m.z,items:m.items,by:m.by},c);return;}
    if(m.t==="bwin"){finish(r,true);return;}
  }
  if(m.t==="bh"){const h=r.p.get(r.host);if(h&&c.alive)wsSend(h,{t:"bh",id:m.id,dmg:Math.min(300,+m.dmg||0),head:m.head?1:0,from:c.id});return;}
  if(!c.alive)return;
  if(m.t==="st")bc(r,{t:"s",i:c.id,d:m.d},c);
  else if(m.t==="sh")bc(r,{t:"sh",i:c.id,b:m.b},c);
  else if(m.t==="pk")bc(r,{t:"pk",id:m.id},c);
  else if(m.t==="sp")bc(r,{t:"sp",o:m.o},c);
  else if(m.t==="kbu")bc(r,{t:"kbu",id:m.id,items:m.items},c);
  else if(m.t==="door")bc(r,{t:"door",i:m.i,open:m.open},c);
  else if(m.t==="dead"){c.alive=false;r.al--;bc(r,{t:"kill",id:c.id,by:0,x:m.x,z:m.z,items:m.items,name:c.name,byName:"",al:r.al});if(r.al<=0)finish(r,false);}
}
function leave(c){const r=c.room;if(!r)return;c.room=null;r.p.delete(c.id);
  if(r.st==="play"){
    if(c.id===r.host){finish(r,false,"host");}
    else if(c.alive){c.alive=false;r.al--;bc(r,{t:"kill",id:c.id,by:0,x:0,z:0,items:[],name:c.name,byName:"",al:r.al});if(r.al<=0)finish(r,false);}
  }
  bc(r,{t:"left",id:c.id});
  if(!r.p.size){rooms.delete(r.id);return;}
  if(r.st==="wait"){if(r.host===c.id)r.host=r.p.keys().next().value;lobby(r);}}
srv.listen(PORT,()=>console.log("PUBG 3D сервер запущен, порт "+PORT));
