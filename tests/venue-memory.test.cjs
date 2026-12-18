const {test}=require('node:test');
const assert=require('node:assert/strict');
require('../dist/currwind.js');
global.checkWind=require('../dist/wind-check.js');
const memory=require('../dist/venue-memory.js');
const forecast=require('../dist/data/2026-08-26_ilca_dun_laoghaire_forecast_context.json');
const data=require('../dist/data/fixtures/nav_2026-08-26.json');
const raw=memory.entry(forecast,data,[]);
const day={...raw,reviewedAt:'2026-08-27T18:00:00Z'};
test('Settori osservati e dati aggregati della giornata reale',()=>{
  assert.equal(day.stats.sectors.SE.count,2);
  assert.equal(day.stats.sectors.E.count,1);
  assert.doesNotMatch(JSON.stringify(day),/"coach"|"lat"|"lon"|"ts"|"samples"/);
  assert.equal(memory.entry(forecast,{wind:[]},[]),null);
  assert.equal(memory.summarize([day],day.field,'SE','','true').count,0);
  assert.equal(memory.summarize([day],day.field,'SE','','magnetic').count,2);
});
test('Fine regata nel fuso del campo e dati pregressi non confermati',()=>{
  const event={...forecast.event,timezone:'Europe/Rome'};
  assert.equal(memory.closing(event,new Date('2026-08-26T14:59:59Z')).closed,false);
  assert.equal(memory.closing(event,new Date('2026-08-26T15:00:00Z')).closed,true);
  assert.ok(!memory.closing({...event,timezone:'errato'}).closed);
  assert.equal(memory.summarize([raw],raw.field).count,0);
  assert.deepEqual(raw.missing,['13:00','15:00','16:00']);
  assert.equal(raw.hours[0].observedDeg,120);
});
test('Medie per giornata, filtro regime, separazione dei campi',()=>{
  const second={...day,date:'2026-08-27',regime:'Termica',stats:{...day.stats,count:9,biasKn:-0.3}};
  const rows=[day,second,{...day,field:'altro'}];
  assert.equal(memory.summarize(rows,day.field).bias,0.5);
  assert.equal(memory.summarize(rows,day.field,'','Termica').count,9);
  const id=race_area=>memory.fieldId({venue:'Cagliari / Poetto',race_area});
  assert.equal(id('Poetto centrale'),id('Poetto centrale, punto confermato'));
  assert.notEqual(id('A'),id('B'));
});
test('Ripristino senza duplicati, esclusione file non validi',()=>{
  const backup={schema_version:'venue_memory.v1',days:[day,day]};
  const restored=memory.restoreRows([],backup);
  assert.deepEqual(restored,[day]);
  assert.deepEqual(memory.restoreRows(restored,backup),restored);
  assert.throws(()=>memory.restoreRows([],data));
  assert.throws(()=>memory.restoreRows([],{...backup,days:[{...day,stats:{count:'test'}}]}));
});
test('Scheda, persistenza, filtro e classificazione del coach',()=>{
  let stored=null;
  const host={};
  Object.assign(global,{forecastContext:forecast,jsonData:data,forecastIndex:[],measuresDate:day.date,
    nowcastCenter:()=>({lat:53.3238,lng:-6.1337}),automaticForecast:()=>null,
    manualMeasures:{demo:true},document:{getElementById:id=>id==='reviewRegime'?{value:'Misto'}:host},escapeHTML:String,
    confirm:()=>true,
    localStorage:{getItem:()=>stored,setItem:(k,v)=>stored=v}});
  memory.render();
  assert.equal(stored,null);
  global.manualMeasures=null;
  memory.render();
  assert.equal(stored,null);
  assert.match(host.innerHTML,/Verifica la giornata/);
  memory.approve();
  assert.equal(stored,null);
  memory.openReview();
  assert.match(host.innerHTML,/Copertura parziale/);
  assert.match(host.innerHTML,/Conferma e archivia/);
  assert.equal(stored,null);
  memory.cancel();
  assert.equal(stored,null);
  memory.openReview();
  global.confirm=()=>false;
  memory.approve();
  assert.equal(stored,null);
  global.confirm=()=>true;
  global.jsonData={...data,wind:data.wind.slice(0,-1)};
  memory.approve();
  assert.equal(stored,null);
  global.jsonData=data;
  memory.openReview();
  memory.approve();
  assert.ok(JSON.parse(stored)[0].reviewedAt);
  assert.equal(JSON.parse(stored)[0].regime,'Misto');
  assert.match(host.innerHTML,/3 misure archiviate/);
  const saved=stored;
  global.forecastContext={...forecast,revision:'2'};
  memory.render();
  assert.equal(stored,saved);
  memory.openReview();
  memory.approve();
  assert.equal(JSON.parse(stored).length,1);
  assert.equal(JSON.parse(stored)[0].revision,'2');
  memory.classify('Sinottico');
  memory.render();
  assert.equal(JSON.parse(stored)[0].regime,'Sinottico');
  memory.filterSector('SE');
  assert.match(host.innerHTML,/2 misure/);
  memory.filterRegime('Termica');
  assert.match(host.innerHTML,/Nessuna giornata/);
});
