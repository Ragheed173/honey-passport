// LOCAL TEST UTILITY ONLY. Never deploy this fault injection server.
const {createServer}=require('node:http');
const upstream=new URL(process.env.HONEY_TEST_EDGE || 'http://127.0.0.1:8000/api/v1');
if(!['localhost','127.0.0.1','[::1]'].includes(upstream.hostname))throw Error('Use a local test Edge API.');
let drop=false;
createServer(async(req,res)=>{
  if(req.url==='/__qa/drop-upload'){drop=true;res.end('armed');return;}
  try {
    const parts=[];for await(const part of req)parts.push(part);
    const target=new URL(upstream);target.pathname=upstream.pathname.replace(/\/$/,'')+new URL(req.url,'http://local').pathname.replace(/^\/api\/v1/,'');
    target.search=new URL(req.url,'http://local').search;
    const headers={...req.headers};delete headers.host;delete headers['content-length'];
    const body=Buffer.concat(parts);
    const response=await fetch(target,{method:req.method,headers,body:body.length?body:undefined});
    const bytes=Buffer.from(await response.arrayBuffer());
    if(drop&&req.method==='PUT'&&target.pathname.includes('/portraits/')&&response.ok){drop=false;res.destroy();return;}
    const reply={};for(const key of ['content-type','cache-control','x-request-id','set-cookie']){
      if(response.headers.has(key))reply[key]=response.headers.get(key);
    }
    res.writeHead(response.status,reply).end(bytes);
  }catch{res.writeHead(503,{'Content-Type':'application/json'}).end('{}');}
}).listen(Number(process.env.HONEY_TEST_FAULT_PORT || 8001),'127.0.0.1');
