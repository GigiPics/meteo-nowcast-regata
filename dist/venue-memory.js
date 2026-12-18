// Aggregate only. Never persist tracks, individual readings or coach identities.
const VenueMemory = (() => {
  const key = 'sailweather.venue_memory.v1';
  const regimes = ['Da classificare','Sinottico','Termica','Misto','Transizione','Convettivo'];
  const sectors = ['N','NE','E','SE','S','SO','O','NO'];
  let field = '', sector = '', regime = '', warning = '';
  function fieldId(event) {
    if (!event?.venue || !event.race_area) return '';
    const area = event.race_area.replace(/,? (?:punto )?confermato(?:;.*)?$/i,'');
    return [event.venue,area].map(s=>s.trim().toLowerCase()).join('|');
  }
  function entry(f,data,index) {
    const event = f?.event;
    const field = fieldId(event);
    if (!field || !CurrWind.validDate(event.valid_date)) return null;
    const {hours,missing,...stats} = checkWind(f,data,index);
    if (!stats.count) return null;
    const {venue,race_area,valid_date:date} = event;
    return {field,date,venue,race_area,revision:f.revision || null,reference:f.wind.direction_reference || '',
      regime:regimes[0],hours,missing,stats,updated:new Date().toISOString()};
  }
  function summarize(rows,field,sector='',regime='',reference='') {
    const days = rows.filter(r=>r.reviewedAt && r.field===field && (!regime || r.regime===regime))
      .map(r=>({date:r.date,regime:r.regime,s:sector ? (r.reference===reference && r.stats.sectors[sector]) : r.stats}))
      .filter(r=>r.s).sort((a,b)=>b.date.localeCompare(a.date));
    const sum = name=>days.reduce((n,d)=>n+d.s[name],0);
    const mean = name=>{
      const values = days.map(d=>d.s[name]).filter(Number.isFinite);
      return values.length ? Number((values.reduce((n,v)=>n+v,0)/values.length).toFixed(1)) : null;
    };
    return {days,count:sum('count'),hits:sum('hits'),bias:mean('biasKn'),mae:mean('maeKn'),
      deg:mean('maeDeg'),directions:sum('directions'),dirHits:sum('directionHits')};
  }
  function read() {
    const rows = JSON.parse(localStorage.getItem(key) || '[]');
    if (!Array.isArray(rows)) throw Error();
    return rows;
  }
  function save(rows) {
    localStorage.setItem(key,JSON.stringify(rows));
    if (typeof ReviewSync!=='undefined') void ReviewSync.flush();
    warning = '';
  }
  function current() {
    if (typeof measuresState!=="undefined" && measuresState.kind!=="ready") return null;
    if (!jsonData || forecastContext?.event?.valid_date!==measuresDate || manualMeasures?.demo) return null;
    const center = nowcastCenter(), fc = forecastContext.event.forecast_center;
    if (!center || !CurrWind.validCoords(fc?.lat,fc?.lon) ||
        CurrWind.distance({lat:center.lat,lon:center.lng},fc)>10) return null;
    const nearest = automaticForecast();
    if (nearest && nearest.path!==activeForecastPath) return null;
    return entry(forecastContext,jsonData,forecastIndex);
  }
  let review = null;
  function closing(event,now=new Date()) {
    const w=event?.time_window_local || {};
    const [from,to]=w.race?.split(/[-–]/) || [];
    const start=w.from || from, end=w.to || to;
    const valid=t=>/^([01]\d|2[0-3]):[0-5]\d$/.test(t);
    if (!CurrWind.validDate(event?.valid_date) || !valid(start) || !valid(end) || start>=end)
      return {message:'Finestra di regata non valida.'};
    const zone=event.timezone;
    const label=start+'–'+end+' · '+(zone || 'ora locale, fuso assente');
    if (!zone) {
      // Older reports have no zone. Wait until the window has closed even at UTC−12.
      const closed=now.getTime()>=Date.parse(event.valid_date+'T'+end+':00-12:00');
      return {closed,label,message:'Fuso mancante. Verifica disponibile dopo la chiusura in tutti i fusi.'};
    }
    try {
      const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',
        day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(p=>[p.type,p.value]));
      const local=parts.year+'-'+parts.month+'-'+parts.day+' '+parts.hour+':'+parts.minute;
      return {closed:local>=event.valid_date+' '+end,label,message:'Confronto provvisorio. Verifica disponibile dalle '+end+' locali.'};
    } catch { return {message:'Fuso orario della previsione non valido.'}; }
  }
  function signature(row) {
    if (!row) return '';
    const {updated,...content}=row;
    return JSON.stringify(content);
  }
  function openReview() {
    warning='';
    const row=current();
    if (!row || !closing(forecastContext.event).closed) return render();
    review=signature(row);
    render();
  }
  function approve() {
    try {
      const row=current();
      if (!row || !closing(forecastContext.event).closed || review!==signature(row)) {
        review=null;
        warning='Dati cambiati. Riapri la verifica.';
        return render();
      }
      const rows=read();
      const prior=rows.find(d=>d.field===row.field && d.date===row.date);
      const choice=document.getElementById('reviewRegime')?.value;
      if (!regimes.includes(choice)) return;
      const action=prior ? 'Sostituire la verifica precedente' : 'Archiviare la verifica';
      if (!confirm(action+' per '+row.race_area+' del '+row.date+' con '+row.stats.count+' misure?')) return;
      row.regime=choice;
      row.reviewedAt=new Date().toISOString();
      save([...rows.filter(d=>d!==prior),row]);
      review=null;
    } catch { warning='Salvataggio locale non riuscito.'; }
    render();
  }
  function reviewPanel(event,row,prior) {
    const state=closing(event);
    const heading='<h3>Verifica di fine giornata</h3><p class="detail-list">'+escapeHTML(event.valid_date+' · '+event.race_area)+'<br>'+escapeHTML(state.label || '')+'</p>';
    if (!row || review!==signature(row)) review=null;
    if (!state.closed) return heading+'<p>'+escapeHTML(state.message)+'</p>';
    if (!row) return heading+'<p>Verifica sospesa. Controlla campo, data e misure valide. I dati demo sono esclusi.</p>';
    const same=prior?.reviewedAt && prior.revision===row.revision && JSON.stringify([prior.stats,prior.hours,prior.missing])===JSON.stringify([row.stats,row.hours,row.missing]);
    if (!review) return heading+(same ? '<p>Verifica confermata e archiviata.</p>' :
      '<button class="btn btn-accent" onclick="VenueMemory.openReview()">Verifica la giornata</button>');
    const s=row.stats;
    const rows=row.hours.map(h=>'<tr><td>'+h.time+'</td><td>'+h.range.join('–')+' → '+h.observedKn+'</td><td>'+
      (h.dirRange?.join('–') || '—')+' → '+(h.observedDeg??'—')+'</td><td>'+h.count+'</td></tr>').join('');
    return heading+'<p class="detail-list">Previsione → media osservata · '+escapeHTML(row.reference || 'riferimento non indicato')+
      '<br>Revisione '+escapeHTML(row.revision?.slice(0,10) || 'non disponibile')+'</p>'+
      '<table style="width:100%;text-align:left"><tr><th>Ora</th><th>Vento kt</th><th>Dir. °</th><th>N</th></tr>'+rows+'</table>'+
      '<p><b>'+s.hits+'/'+s.count+' in fascia di intensità</b> · vento '+(s.biasKn===0?'in media sul valore centrale':Math.abs(s.biasKn)+' kt più '+(s.biasKn>0?'forte':'debole')+' del previsto in media')+
      '<br>Errore assoluto medio '+s.maeKn+' kt'+(s.directions?' · '+s.maeDeg+'°<br>Direzione in fascia '+s.directionHits+'/'+s.directions:' · direzione non verificabile')+'</p>'+
      (row.missing.length?'<p><b>Copertura parziale.</b> Ore senza confronto '+row.missing.join(', ')+'. Le conclusioni valgono solo per le misure disponibili.</p>':'<p>Almeno una misura per ogni ora della finestra.</p>')+
      '<label>Regime osservato <select id="reviewRegime">'+options(regimes,document.getElementById('reviewRegime')?.value || prior?.regime || regimes[0])+'</select></label>'+
      '<button class="btn btn-accent" onclick="VenueMemory.approve()">Conferma e archivia</button>'+
      '<button class="btn btn-ghost" onclick="VenueMemory.cancel()">Chiudi senza archiviare</button>';
  }
  function classify(value) {
    try {
      if (!regimes.includes(value)) return;
      const rows = read(), f = forecastContext.event;
      const row = rows.find(r=>r.field===fieldId(f) && r.date===f.valid_date);
      if (row && row.reviewedAt && row.regime!==value) {
        row.regime=value;
        row.reviewedAt=new Date().toISOString();
        save(rows);
      }
    } catch { warning = 'Regime non salvato.'; }
    render();
  }
  function options(values,selected) {
    return values.map(v=>'<option'+(v===selected?' selected':'')+'>'+v+'</option>').join('');
  }
  function render() {
    const host = document.getElementById('venueMemory');
    if (!host) return;
    if (review && typeof measuresState!=='undefined' && measuresState.kind==='loading' && host.innerHTML) return;
    const event = forecastContext?.event, id = fieldId(event);
    if (!id) {
      host.innerHTML='<section id="reviewSync"></section>';
      if (typeof ReviewSync!=='undefined') ReviewSync.display();
      return;
    }
    if (field!==id) { field=id; sector=''; regime=''; }
    let rows;
    try { rows=read(); } catch { host.textContent='Archivio locale non accessibile.'; return; }
    const prior = rows.find(r=>r.field===id && r.date===event.valid_date);
    const today = prior?.reviewedAt ? prior : null;
    const ref = forecastContext.wind.direction_reference || '';
    const result = summarize(rows,id,sector,regime,ref);
    const pending = current();

    const lines = result.days.map(d=>'<tr><td>'+d.date+'</td><td>'+d.regime+'</td><td>'+d.s.count+'</td><td>'+d.s.biasKn+'</td></tr>').join('');
    host.innerHTML = reviewPanel(event,pending,prior) + '<section id="reviewSync"></section>' + '<h3>Memoria del campo</h3><p class="detail-list">'+escapeHTML(event.race_area)+' · memoria del dispositivo<br>'+
      (warning || (today ? today.date+' · '+today.stats.count+' misure archiviate' : prior ? 'Registrazione precedente da verificare. Esclusa dalle statistiche.' : 'Nessuna verifica archiviata per questa data.'))+'</p>'+
      (today ? '<label>Regime della giornata <select onchange="VenueMemory.classify(this.value)">'+options(regimes,today.regime)+'</select></label>' : '')+
      '<p class="detail-list">Confronto storico · settore osservato '+escapeHTML(ref==='magnetic'?'magnetico':ref==='true'?'vero':ref)+'</p>'+
      '<label>Settore <select onchange="VenueMemory.filterSector(this.value)"><option value="">Tutti</option>'+options(sectors,sector)+'</select></label> '+
      '<label>Regime <select onchange="VenueMemory.filterRegime(this.value)"><option value="">Tutti</option>'+options(regimes,regime)+'</select></label>'+
      (result.days.length ? '<p class="detail-list"><b>'+result.days.length+' giornate · '+result.count+' misure</b><br>Intensità in fascia '+result.hits+'/'+result.count+
        ' · scarto medio '+(result.bias>0?'+':'')+result.bias+' kt<br>Errore assoluto medio '+result.mae+' kt'+
        (result.directions ? ' · '+result.deg+'°<br>Direzione in fascia '+result.dirHits+'/'+result.directions : '')+
        '<br>Ogni giornata pesa allo stesso modo negli errori medi. Il segno + indica vento più forte del previsto.</p>'+
        '<details><summary>Giornate incluse</summary><table style="width:100%;text-align:left"><tr><th>Data</th><th>Regime</th><th>N</th><th>Δ kt</th></tr>'+lines+'</table></details>'
        : '<p>Nessuna giornata con questi filtri.</p>')+
      (rows.length ? '<button class="btn btn-ghost" onclick="VenueMemory.download()">Esporta tutti i campi · JSON</button>' : '')+
      '<label class="btn btn-ghost">Importa memoria JSON<input hidden type="file" accept=".json" onchange="VenueMemory.restore(this.files[0])"></label>';
    if (typeof ReviewSync!=='undefined') ReviewSync.display();
  }
  function restoreRows(rows,backup) {
    if (backup?.schema_version!=='venue_memory.v1' || !Array.isArray(backup.days)) throw Error();
    function clean(s) {
      const out = {};
      for (const k of ['count','hits','directions','directionHits','observedKn','biasKn','maeKn','maeDeg']) {
        if (!Number.isFinite(s[k]) && !(k==='maeDeg' && s[k]===null)) throw Error();
        out[k]=s[k];
      }
      if (!Number.isInteger(out.count) || out.count<1 || out.hits>out.count || out.directions>out.count ||
          out.directionHits>out.directions || out.maeKn<0 || out.maeDeg<0 || out.maeDeg>180) throw Error();
      return out;
    }
    const next = [...rows];
    for (const r of backup.days) {
      if (!CurrWind.validDate(r.date) || !regimes.includes(r.regime) ||
          !['venue','race_area','field','reference','updated'].every(k=>typeof r[k]==='string') ||
          !(r.revision===null || typeof r.revision==='string')) throw Error();
      const {field,date,venue,race_area,revision,reference,regime,updated}=r;
      if (field!==fieldId({venue,race_area})) throw Error();
      const stats = {...clean(r.stats),sectors:{}};
      for (const k of sectors) if (r.stats.sectors?.[k]) stats.sectors[k]=clean(r.stats.sectors[k]);
      const item={field,date,venue,race_area,revision,reference,regime,updated,stats};
      if (typeof r.reviewedAt==='string' && Number.isFinite(Date.parse(r.reviewedAt)) && Date.parse(r.reviewedAt)<=Date.now())
        item.reviewedAt=r.reviewedAt;
      if (Array.isArray(r.hours) && Array.isArray(r.missing)) {
        item.hours=r.hours;
        item.missing=r.missing;
      }
      const old=next.findIndex(d=>d.field===field && d.date===date);
      if (old<0) next.push(item);
      else if (!next[old].reviewedAt && item.reviewedAt) next[old]=item;
    }
    return next;
  }
  async function restore(file) {
    if (!file) return;
    try {
      const backup=JSON.parse(await file.text());
      const rows=read(), next=restoreRows(rows,backup);
      const pending=next.filter(d=>!d.reviewedAt).length;
      save(next);
      alert('Giornate aggiunte '+(next.length-rows.length)+'. Verifiche confermate conservate. Da verificare '+pending+'.');
    } catch { alert('Importazione non riuscita. Controlla il file e lo spazio disponibile.'); }
    render();
  }
  function download() {
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([JSON.stringify({schema_version:'venue_memory.v1',days:read()},null,2)],{type:'application/json'}));
    link.download='memoria_campi_'+new Date().toISOString().slice(0,10)+'.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  }
  return {restore,restoreRows,entry,summarize,fieldId,closing,openReview,approve,cancel(){review=null;render();},render,classify,download,
    filterSector(value){sector=value;render();},filterRegime(value){regime=value;render();}};
})();
if (typeof module!=='undefined') module.exports=VenueMemory;
