const { chromium } = require(process.env.NODE_PATH ? 'puppeteer' : './node_modules/puppeteer');
(async()=>{const b=await chromium.launch();const p=await b.newPage();await p.setViewport({width:1200,height:800});
await p.goto('http://localhost:8787/memorial.html',{waitUntil:'networkidle0'});
await new Promise(r=>setTimeout(r,800));
const info = await p.evaluate(()=>({
  cards: document.querySelectorAll('.mem-card').length,
  imgs: document.querySelectorAll('.mem-av img').length,
  inis: document.querySelectorAll('.mem-av .ini').length,
  heading: (document.querySelector('h1,h2,.mem-title')||{}).textContent
}));
console.log(JSON.stringify(info));
await p.screenshot({path:'test/memorial-live.png'});await b.close();})().catch(e=>{console.error(e);process.exit(1)})
