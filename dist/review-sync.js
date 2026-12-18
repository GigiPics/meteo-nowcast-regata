// The confirmed archive is also the persistent outbox. Only receipts can mark it delivered.
const ReviewSync=(()=>{
  const key='sailweather.sync.writer.v1', ledger='sailweather.sync.receipts.v1';
  const memory='sailweather.venue_memory.v1';
  let busy=false, notice='';
  function rows(){
    return JSON.parse(localStorage.getItem(memory)||'[]').filter(r=>r.reviewedAt);
  }
  async function call(token,action,fields={}){
    const res=await fetch('/api/verifiche',{method:'POST',cache:'no-store',redirect:'error',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
      body:JSON.stringify({action,...fields}),signal:AbortSignal.timeout(18000)});
    if(!res.ok)throw Error(res.status===401?'Codice non valido':res.status===400?'Verifica da controllare':'Servizio non disponibile');
    return res.json();
  }
  function entry(r){
    const {venue,race_area,date,reference,revision,regime,stats,missing,reviewedAt}=r;
    return {venue,race_area,date,reference,revision,regime,stats,missing,reviewedAt};
  }
  function identity(r){return JSON.stringify([r.field,r.date,r.revision,r.reviewedAt,r.regime]);}
  function receipts(){return JSON.parse(localStorage.getItem(ledger)||'{}');}
  function display(){
    const host=document.getElementById('reviewSync');
    if(!host)return;
    const active=!!localStorage.getItem(key), list=rows(), saved=receipts();
    const done=list.filter(r=>saved[identity(r)]?.received).length;
    const waiting=list.filter(r=>saved[identity(r)]?.id && !saved[identity(r)].received).length;
    const status=active ? 'Ricevute dal PC '+done+'/'+list.length+' · in coda online '+waiting+' · da inviare '+(list.length-done-waiting)
      : 'Abbina questo dispositivo per inviare al PC solo i riepiloghi confermati, inclusi quelli già salvati.';
    host.innerHTML='<h3>Banca dati del PC</h3><p class="detail-list">'+status+'<br>'+(busy?'Sincronizzazione in corso…':notice)+'</p>'+
      (active?'<button class="btn btn-ghost" onclick="ReviewSync.flush()">Sincronizza ora</button><button class="btn btn-ghost" onclick="ReviewSync.unlink()">Scollega dispositivo</button>':
        '<button class="btn btn-accent" onclick="ReviewSync.pair()">Abbina dispositivo</button>');
  }
  async function pair(){
    const token=prompt('Inserisci il codice telefono di SailWeather dal PC. Non usare il codice del ricevitore.')?.trim();
    if(!token)return;
    try{
      if(!/^[A-Za-z0-9_-]{32}$/.test(token) || !(await call(token,'pair')).paired)throw Error();
      localStorage.setItem(key,token);
      notice='Dispositivo abbinato';
      await flush();
    }catch{notice='Abbinamento non riuscito. Controlla il codice e la connessione.';display();}
  }
  function unlink(){
    if(!confirm('Interrompere i prossimi invii? Le verifiche già inviate restano nella coda e sul PC.'))return;
    localStorage.removeItem(key);notice='';display();
  }
  async function flush(){
    if(busy)return;
    try{
      const token=localStorage.getItem(key);
      if(!token)return;
      busy=true;notice='';display();
      const saved=receipts();
      for(const row of rows()){
        if(localStorage.getItem(key)!==token)break;
        const k=identity(row);
        let receipt=saved[k];
        if(receipt?.received)continue;
        try{
          if(receipt?.id){
            const r=await call(token,'status',{id:receipt.id});
            if(r.state==='received')receipt.received=true;
            else if(r.state==='missing'||Date.now()-receipt.sent>7*86400000)receipt=null;
            else if(r.id)receipt.id=r.id;
          }
          if(!receipt){
            const r=await call(token,'send',{row:entry(row)});
            if(!r.queued||!r.id)throw Error();
            receipt={id:r.id,sent:Date.now()};
          }
          saved[k]=receipt;
          localStorage.setItem(ledger,JSON.stringify(saved));
        }catch(e){
          notice=e.message==='Codice non valido'?'Codice non valido. Ripeti l’abbinamento.':
            'Consegna in attesa. Nuovo tentativo automatico con l’app aperta.';
          if(e.message!=='Verifica da controllare')break;
        }
      }
    }catch{notice='Archivio locale non accessibile.';}
    finally{busy=false;display();}
  }
  window.addEventListener('online',flush);
  window.addEventListener('load',flush);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)flush();});
  setInterval(()=>{if(!document.hidden)flush();},120000);
  return {pair,unlink,flush,display};
})();
