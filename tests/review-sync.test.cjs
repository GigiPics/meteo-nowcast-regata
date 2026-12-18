const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
test('Offline, nuova consegna, ricevuta PC e filtro delle verifiche',async()=>{
  const values=new Map(), listeners={},host={};
  const token='x'.repeat(32);
  const localStorage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const calls=[];
  let offline=false,delivered=false;
  const ctx=vm.createContext({localStorage,AbortSignal,setInterval(){},window:{addEventListener:(k,v)=>listeners[k]=v},
    document:{getElementById:()=>host,addEventListener(){}},prompt:()=>token,confirm:()=>true,
    fetch:async(url,opts)=>{
      assert.equal(url,'/api/verifiche');
      const body=JSON.parse(opts.body);
      if(offline)throw Error('offline');
      calls.push(body.action);
      if(body.action==='send'){
        assert.equal(body.row.date,'2026-08-26');
        assert.equal(body.row.hours,undefined);
      }
      return {ok:true,json:async()=>({queued:true,id:'test',paired:true,state:delivered?'received':'waiting'})};
    }});
  vm.runInContext(fs.readFileSync(require.resolve('../dist/review-sync.js'),'utf8')+';globalThis.sync=ReviewSync;',ctx);
  await ctx.sync.pair();
  values.set('sailweather.venue_memory.v1',JSON.stringify([{date:'2026-08-25'},{date:'2026-08-26',reviewedAt:'2026-08-27T18:00:00Z',hours:[1]}]));
  offline=true;
  await ctx.sync.flush();
  assert.match(host.innerHTML,/da inviare 1/);
  offline=false;
  await listeners.online();
  assert.match(host.innerHTML,/in coda online 1/);
  delivered=true;
  await ctx.sync.flush();
  await ctx.sync.flush();
  assert.deepEqual(calls,['pair','send','status']);
  assert.match(host.innerHTML,/Ricevute dal PC 1\/1/);
});
