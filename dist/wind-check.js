// Compare individual wind observations against the active hourly forecast.
function checkWind(forecast, data, index = []) {
  const event = forecast?.event, wind = forecast?.wind, center = event?.forecast_center;
  const meta = data?.meta || {};
  const empty = reason => ({reason, count:0, hours:[]});
  if (!event || !CurrWind.validCoords(center?.lat,center?.lon) || !Array.isArray(wind?.hourly))
    return empty('Previsione oraria o centro assente.');
  if (!data?.wind?.length) return empty('Nessuna misura di vento disponibile.');
  if (meta.wind_speed_unit && !['kn','kt','kts'].includes(meta.wind_speed_unit))
    return empty('Unità del vento incompatibile.');
  const ref = meta.wind_dir_ref || meta.dir_ref;
  const directionOK = !!ref && ref === wind.direction_reference && (!meta.dir_convention || meta.dir_convention === 'from');
  const window = event.time_window_local || {};
  const race = window.race?.split(/[-–]/) || [];
  const start = window.from || race[0], end = window.to || race[1];
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!clock.test(start) || !clock.test(end) || start >= end) return empty('Finestra oraria non disponibile.');
  function range(value) {
    const pair = typeof value === 'string' && /^\d+(\.\d+)?\s*[-–]\s*\d+(\.\d+)?$/.test(value)
      ? value.split(/[-–]/).map(Number) : value;
    return Array.isArray(pair) && pair.length === 2 && pair.every(v=>Number.isFinite(v) && v>=0) ? pair : null;
  }
  const slots = wind.hourly.map(h=>({
    time:h.h || h.time, speed:range(h.speed_kn_range ?? h.speed_kn),
    dir:range(h.direction_deg_range ?? h.direction_deg), samples:[]
  })).filter(h=>clock.test(h.time)).sort((a,b)=>a.time.localeCompare(b.time));
  const others = index.filter(i=>(i.date || i.valid_date) === event.valid_date)
    .map(i=>i.forecast_center).filter(c=>CurrWind.validCoords(c?.lat,c?.lon) && CurrWind.distance(c,center)>0.001);
  let formatter;
  if (event.timezone) {
    try {
      formatter = new Intl.DateTimeFormat('sv-SE',{timeZone:event.timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    } catch { return empty('Fuso orario non valido.'); }
  }
  function local(r) {
    if (r.date && clock.test(r.time)) return r.date+' '+r.time;
    const ts = r.ts;
    if (formatter && (Number.isFinite(ts) || /(?:Z|[+-]\d\d:\d\d)$/.test(ts))) {
      const dt = new Date(ts);
      if (Number.isFinite(+dt)) return formatter.format(dt);
    }
    return typeof ts === 'string' ? ts.slice(0,16).replace('T',' ') : '';
  }
  const seen = new Set(), samples = [];
  for (const r of data.wind) {
    const stamp = local(r), time = stamp.slice(11);
    if (stamp.slice(0,10)!==event.valid_date || !clock.test(time) || time<start || time>=end) continue;
    if (!CurrWind.validCoords(r.lat,r.lon) || !Number.isFinite(r.speed) || r.speed<0) continue;
    const nm = CurrWind.distance(r,center);
    if (nm>10 || others.some(c=>CurrWind.distance(r,c)<=nm)) continue;
    const key = r.id || JSON.stringify([r.ts ?? stamp,r.lat,r.lon,r.speed,r.dir]);
    if (seen.has(key)) continue;
    seen.add(key);
    const slot = slots.findLast(h=>h.time<=time);
    if (!slot?.speed || slot.speed[0]>slot.speed[1]) continue;
    const minutes = t=>Number(t.slice(0,2))*60+Number(t.slice(3));
    if (minutes(time)-minutes(slot.time)>=60) continue;
    const [lo,hi] = slot.speed;
    const sample = {time,speed:r.speed,delta:r.speed-(lo+hi)/2,hit:r.speed>=lo && r.speed<=hi};
    if (directionOK && slot.dir && slot.dir.every(d=>d<=360) && r.speed>0 && Number.isFinite(r.dir) && r.dir>=0 && r.dir<=360) {
      const [a,b] = slot.dir, span = (b-a+360)%360;
      if (span<180) {
        sample.dir = r.dir;
        sample.sector = ['N','NE','E','SE','S','SO','O','NO'][Math.floor((r.dir+22.5)/45)%8];
        sample.turn = (r.dir-a-span/2+540)%360-180;
        sample.dirHit = Math.abs(sample.turn)<=span/2;
      }
    }
    samples.push(sample);
    slot.samples.push(sample);
  }
  if (!samples.length) return empty('Nessuna misura confrontabile per campo, data e orario.');
  function summary(list) {
    const dirs = list.filter(s=>s.turn!=null);
    const mean = (rows,fn)=>rows.length ? Number((rows.reduce((n,r)=>n+fn(r),0)/rows.length).toFixed(1)) : null;
    return {count:list.length, observedKn:mean(list,r=>r.speed), biasKn:mean(list,r=>r.delta),
      maeKn:mean(list,r=>Math.abs(r.delta)), hits:list.filter(r=>r.hit).length,
      directions:dirs.length, maeDeg:mean(dirs,r=>Math.abs(r.turn)), directionHits:dirs.filter(r=>r.dirHit).length};
  }
  const sectors = {};
  for (const sector of new Set(samples.map(s=>s.sector).filter(Boolean))) {
    sectors[sector] = summary(samples.filter(s=>s.sector===sector));
  }
  const hours = slots.filter(h=>h.samples.length).map(h=>{
    const dirs = h.samples.filter(s=>s.dir!=null);
    const component = fn=>dirs.reduce((n,s)=>n+fn(s.dir*Math.PI/180),0);
    const x=component(Math.cos), y=component(Math.sin);
    const observedDeg=Math.hypot(x,y)<1e-6 ? null : Math.round(Math.atan2(y,x)*180/Math.PI+360)%360;
    return {time:h.time,range:h.speed,dirRange:h.dir,observedDeg,...summary(h.samples)};
  });
  const missing = [];
  for (let h=Number(start.slice(0,2));h<24;h++) {
    const time=String(h).padStart(2,'0')+':00';
    if (time>=end) break;
    if (!samples.some(s=>s.time.slice(0,2)===time.slice(0,2))) missing.push(time<start?start:time);
  }
  return {...summary(samples),sectors,hours,missing};
}

function exportWindCheck() {
  const result = checkWind(forecastContext,jsonData,forecastIndex);
  if (!result.count || forecastContext.event.valid_date !== measuresDate) return;
  const {valid_date,venue,race_area,forecast_center} = forecastContext.event;
  const report = {schema_version:'wind_check.v1',valid_date,venue,race_area,forecast_center,
    revision:forecastContext.revision,generated_at:new Date().toISOString(),...result};
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
  link.download = valid_date+'_'+String(race_area || venue).replace(/[^a-z0-9]+/gi,'_')+'_vento.json';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}
function renderWindCheck() {
  const host = document.getElementById('windCheck');
  if (!host) return;
  const result = forecastContext?.event?.valid_date === measuresDate
    ? checkWind(forecastContext,jsonData,forecastIndex) : {reason:'Seleziona la data della previsione.'};
  const r = result;
  host.innerHTML = '<h3>Verifica del vento · CurrWindNav</h3>' + (r.reason ? '<p>'+r.reason+'</p>' :
    '<p class="detail-list">'+r.hits+'/'+r.count+' misure nella fascia prevista · scarto medio '+(r.biasKn>0?'+':'')+r.biasKn+' kt · errore assoluto medio '+r.maeKn+' kt<br>'+
    (r.directions ? 'Direzione nella fascia '+r.directionHits+'/'+r.directions+' · errore assoluto medio '+r.maeDeg+'°' : 'Direzione non confrontabile. Verifica il riferimento magnetico o vero.')+
    '</p><table style="width:100%;text-align:left"><thead><tr><th>Ora</th><th>Prev. kt</th><th>Media kt</th><th>N</th></tr></thead><tbody>'+
    r.hours.map(h=>'<tr><td>'+h.time+'</td><td>'+h.range.join('–')+'</td><td>'+h.observedKn+'</td><td>'+h.count+'</td></tr>').join('')+
    '</tbody></table><p class="detail-list">Scarti rispetto al centro della fascia. Segno positivo con vento più forte del previsto. Solo misure più vicine a questo centro tra i campi indicizzati del giorno, entro 10 NM.</p><button class="btn btn-ghost" onclick="exportWindCheck()">Esporta confronto JSON</button>');
}
if (typeof module !== 'undefined') module.exports = checkWind;
