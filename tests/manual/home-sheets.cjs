// node tests/manual/home-sheets.cjs after npm run build.
// Keep _compare/before read-only. Left is f3db2fa, right is the staged renderer.
const fs = require('node:fs');
const {gzipSync} = require('node:zlib');
const {chromium} = require('playwright');
const scenes = require('./compare.cjs');
const root = '_compare/views';
const write = (file,data) => fs.writeFileSync(root+'/'+file,data);
const json = (file,data) => write(file,JSON.stringify(data,null,2));
const png = (file,data) => write(file+'.png',Buffer.from(data,'base64'));

async function capture(browser, label, file) {
  const dir = root+'/'+label;
  fs.mkdirSync(dir,{recursive:true});
  const page = await browser.newPage({viewport:{width:1366,height:700}});
  try {
    // scenes installs the pointer stub and seeded random before loading Home.
    const rows = await scenes(page,file,dir);
    for (const [i,row] of rows.entries()) {
      const {data,...pose} = await page.evaluate(i=>{
        const {H3,H3S}=probe;
        H3.manual=true;
        H3S.rest(Math.max(0,i-1));
        if(i) H3S.forward(i);
        else H3S.replay(0);
        const duration=H3.total();
        if(!duration || !H3.seek(duration/2)) throw Error('Missing transition '+i);
        const canvas=H3.renderer.domElement;
        const gl=H3.renderer.getContext();
        const frame={duration,camera:{...H3.cam},data:canvas.toDataURL().split(',')[1]};
        if(gl.isContextLost() || gl.getError()) throw Error('WebGL error '+i);
        H3.finishNow();
        return frame;
      },i);
      png(label+'/'+row.name+'-mid',data);
      row.mid=pose;
    }
    const bytes=fs.readFileSync(file);
    json(label+'/metrics.json',{raw:bytes.length,gzip:gzipSync(bytes,{level:9}).length,rows});
    console.table(rows);
    return rows;
  } finally { await page.close(); }
}

async function sheet(page,name) {
  const urls=['','-mid'].flatMap(suffix=>['before','after'].map(label=>
    'data:image/png;base64,'+fs.readFileSync(root+'/'+label+'/'+name+suffix+'.png','base64')));
  const {data,preview,diff}=await page.evaluate(async ({urls,name})=>{
    const images=await Promise.all(urls.map(async src=>{
      const img=new Image(); img.src=src; await img.decode(); return img;
    }));
    const canvas=document.createElement('canvas'), g=canvas.getContext('2d');
    const w=images[0].width,h=images[0].height;
    canvas.width=2*w; canvas.height=2*(h+38);
    g.fillStyle='#212937'; g.fillRect(0,0,canvas.width,canvas.height);
    const diff=[];
    for(let i=0;i<4;i++){
      const x=i%2*w, y=(i>>1)*(h+38);
      g.font='20px Arial'; g.fillStyle='white';
      g.fillText([name,i<2?'Rest':'Halfway',i%2?'After':'Before'].join('   /   '),x+16,y+26);
      g.drawImage(images[i],x,y+38,w,h);
      if(i%2){
        const a=g.getImageData(0,y+38,w,h).data,b=g.getImageData(w,y+38,w,h).data;
        let changed=0,large=0,total=0;
        for(let j=0;j<a.length;j+=4){
          let d=0;
          for(let k=j;k<j+3;k++){const n=Math.abs(a[k]-b[k]);d=Math.max(d,n);total+=n;}
          if(d)changed++;
          if(d>16)large++;
        }
        diff.push({changed,large,mean:total/(w*h*3)});
      }
    }
    const small=document.createElement('canvas');
    small.width=w; small.height=h+38; small.getContext('2d').drawImage(canvas,0,0,w,h+38);
    return {data:canvas.toDataURL().split(',')[1],preview:small.toDataURL().split(',')[1],diff};
  },{urls,name});
  png(name,data); png(name+'-preview',preview);
  return diff;
}

(async()=>{
  const browser=await chromium.launch({headless:true});
  try {
    const before=await capture(browser,'before','_compare/before/home3d.js');
    const after=await capture(browser,'after','_site/dist/home3d.js');
    const page=await browser.newPage(), diffs={};
    await page.addInitScript(()=>{Element.prototype.requestPointerLock=()=>{};});
    await page.goto('about:blank');
    for(const [i,row] of after.entries()){
      for(const key of ['camera','mid']){
        if(JSON.stringify(before[i][key])!==JSON.stringify(row[key])) throw Error(row.name+' '+key+' mismatch');
      }
      diffs[row.name]=await sheet(page,row.name);
    }
    json('diff.json',diffs);
  } finally { await browser.close(); }
})();
