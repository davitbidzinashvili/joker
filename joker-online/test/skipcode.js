const BASE='http://localhost:3999';
const post=(p,b)=>fetch(BASE+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(async r=>({status:r.status,...(await r.json())}));
(async()=>{
  const email='skip'+Date.now()+'@example.com', phone='5'+String(Math.floor(10000000+Math.random()*89999999));
  const s=await post('/api/register/start',{name:'სკიპი',email,phone,password:'secret123'});
  await post('/api/register/verify',{pendingId:s.pendingId,emailCode:s.devCodes.email,phoneCode:s.devCodes.phone===undefined?'':'000000'});
  // მეილი დადასტურდა, ნომერი — არა. თავიდან დაწყებისას მეილი აღარ უნდა იკითხოს:
  const s2=await post('/api/register/start',{name:'სკიპი',email,phone,password:'secret123'});
  console.log('მეორე მცდელობა need =',JSON.stringify(s2.need),'| მეილის კოდი გაიგზავნა?',!!(s2.devCodes&&s2.devCodes.email));
  const v=await post('/api/register/verify',{pendingId:s2.pendingId,phoneCode:s2.devCodes.phone});
  console.log('დასრულდა:',v.done);
  const home=await fetch(BASE+'/'); console.log('index.html:',home.status);
  const js=await fetch(BASE+'/app.js'); console.log('app.js:',js.status);
})();
