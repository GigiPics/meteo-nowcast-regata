const {createHash,timingSafeEqual}=require('node:crypto');
const topic='https://fra1.vercel-queue.com/api/v3/topic/sailweather-reviews-v1';
const consumer=topic+'/consumer/archivio-pc';
const hashes={
  telefono:'9acaf7db67a865557157afcd27661dfca4b733b8a4228aa85ea6316264e7860a',
  ricevitore:'460828675e191dc8da026b26d98c79fb2682c0340b0bc72cc33d7e003fdc2f18'
};
const digest=s=>createHash('sha256').update(s).digest();
module.exports=async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  const reply=(status,data)=>res.status(status).json(data);
  if(req.method!=='POST')return reply(405,{error:'post'});
  const {action,row,receipt,id}=req.body||{};
  const role=['send','status','pair'].includes(action)?'telefono':'ricevitore';
  const token=(req.headers.authorization||'').match(/^Bearer ([A-Za-z0-9_-]{32})$/)?.[1];
  if(!token || !timingSafeEqual(digest(token),Buffer.from(hashes[role],'hex')))return reply(401,{error:'access'});
  const oidc=req.headers['x-vercel-oidc-token']||process.env.VERCEL_OIDC_TOKEN;
  if(!oidc)return reply(503,{error:'oidc'});
  const call=(url,headers={},body,method='POST')=>fetch(url,{method,headers:{Authorization:'Bearer '+oidc,...headers},
    body,redirect:'error',signal:AbortSignal.timeout(9000)});
  const accept={Accept:'application/x-ndjson'};
  const unavailable=r=>reply(502,{error:'queue',status:r.status});
  try{
    if(action==='pair')return reply(200,{paired:true});
    if(action==='send'||action==='probe'){
      const test=action==='probe';
      if(!test && (!row?.reviewedAt || !row.date || !row.race_area || !row.venue || !(row.stats?.count>0) ||
          !Number.isFinite(Date.parse(row.reviewedAt)) || Date.parse(row.reviewedAt)>Date.now()+60000))
        return reply(400,{error:'review'});
      const body=JSON.stringify(test?{probe:true}:{row});
      if(Buffer.byteLength(body)>32768)return reply(413,{error:'size'});
      const r=await call(topic,{'Content-Type':'application/json','Vqs-Retention-Seconds':'604800',
        'Vqs-Idempotency-Key':digest(body).toString('hex')},body);
      if(!r.ok)return unavailable(r);
      const data=await r.json();
      return reply(200,{queued:true,id:data.messageId||null});
    }
    if(action==='pull'){
      const r=await call(consumer,{...accept,'Vqs-Max-Messages':'5','Vqs-Visibility-Timeout-Seconds':'180'});
      if(r.status===204)return reply(200,{items:[]});
      if(!r.ok)return unavailable(r);
      const items=(await r.text()).trim().split(/\r?\n/).filter(Boolean).map(line=>{
        const m=JSON.parse(line);
        return {id:m.messageId,receipt:m.receiptHandle,payload:JSON.parse(Buffer.from(m.body,'base64').toString('utf8'))};
      });
      return reply(200,{items});
    }
    if(action==='ack' && typeof receipt==='string' && receipt.length>5){
      const r=await call(consumer+'/lease/'+encodeURIComponent(receipt),{},undefined,'DELETE');
      return r.ok?reply(200,{acked:true}):unavailable(r);
    }
    if(action==='status' && typeof id==='string' && /^[a-zA-Z0-9_-]{4,256}$/.test(id)){
      const r=await call(consumer+'/id/'+encodeURIComponent(id),{...accept,'Vqs-Visibility-Timeout-Seconds':'0'});
      if(r.status===409){
        const d=await r.json().catch(()=>({}));
        return reply(200,{state:'waiting',id:d.originalMessageId||id});
      }
      if(![200,204,404,410].includes(r.status))return unavailable(r);
      return reply(200,{state:r.status===410?'received':r.status===404?'missing':'waiting'});
    }
    return reply(400,{error:'action'});
  }catch{return reply(503,{error:'queue_unavailable'});}
};
