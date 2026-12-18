const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
require('../dist/currwind.js');
const checkWind = require('../dist/wind-check.js');
const date = '2026-12-18';
const a = {lat:37.0584167,lon:-8.1436667};
const b = {lat:37.0628333,lon:-8.12975};
const fields = [b,a].map((forecast_center,i)=>({forecast_center,date,path:i?'A':'B'}));
const center = {lat:a.lat,lng:a.lon};
const context = vm.createContext({CurrWind,document:{addEventListener(){},getElementById(){}},
  window:{addEventListener(){}},setInterval(){},selectForecast(){},nowcastBusy:false,
  measuresDate:date,nowcastCenter:()=>center,activeForecastPath:'B',forecastIndex:fields});
vm.runInContext(fs.readFileSync(require.resolve('../dist/auto-forecast.js'),'utf8'),context);
test('Vilamoura A precede B per distanza, indipendentemente dall’ordine',()=>{
  assert.equal(context.automaticForecast().path,'A');
  assert.equal(context.nearestForecast([...fields].reverse(),{lat:b.lat,lng:b.lon},date).path,'B');
  assert.equal(context.nearestForecast(fields,center,'2026-12-17'),null);
  assert.equal(context.nearestForecast(fields,{lat:38,lng:a.lon},date),null);
  assert.equal(context.nearestForecast(fields,null,date),null);
});
const forecast = {event:{valid_date:date,forecast_center:a,timezone:'Europe/Lisbon',
  time_window_local:{from:'10:30',to:'17:00'}},wind:{direction_reference:'magnetic',
  hourly:[{h:'10:00',speed_kn_range:[10,14],direction_deg_range:[350,10]}]}};
const sample = {...a,ts:'2026-12-18T11:40:00+01:00',dir:358,speed:13};
const meta = {wind_dir_ref:'magnetic'};
test('Filtra campo adiacente, duplicati, altre date, fuori finestra e ore scoperte',()=>{
  const wind = [sample,sample,{...sample,...b},{...sample,lat:39},
    {...sample,ts:'2026-12-17T10:40:00Z'},{...sample,ts:'2026-12-18T10:29:00Z'},
    {...sample,ts:'2026-12-18T11:02:00Z'}];
  const r = checkWind(forecast,{meta,wind},fields);
  assert.equal(r.count,1);
  assert.equal(r.maeDeg,2);
  assert.equal(r.directionHits,1);
  assert.equal(r.biasKn,1);
  assert.equal(r.hits,1);
});
test('Nessuna direzione inventata in assenza di riferimento coerente',()=>{
  assert.equal(checkWind(forecast,{wind:[sample]}).directions,0);
  assert.equal(checkWind(forecast,{meta:{wind_dir_ref:'true'},wind:[sample]}).directions,0);
  assert.equal(checkWind(forecast,{wind:[]}).count,0);
  assert.equal(checkWind(forecast,{wind:[sample],meta:{wind_speed_unit:'m/s'}}).count,0);
});
test('Dún Laoghaire 26 agosto, archivio reale, tre misure nella finestra di gara',()=>{
  const f = require('../dist/data/2026-08-26_ilca_dun_laoghaire_forecast_context.json');
  const data = require('../dist/data/fixtures/nav_2026-08-26.json');
  const r = checkWind(f,data);
  assert.deepEqual([r.count,r.hits,r.biasKn,r.maeDeg,r.directionHits],[3,2,1.3,11.7,1]);
});
test('Una risposta tardiva non sostituisce la selezione dopo il cambio di centro',async()=>{
  context.fetch = async path=>({ok:true,json:async()=>{
    if(path.includes('index')) return {forecasts:fields};
    center.lat=b.lat; center.lng=b.lon;
    return {...forecast,schema_version:'forecast_context.v1'};
  }});
  await context.refreshPublishedForecast();
  assert.equal(context.activeForecastPath,'B');
});
test('Scheda Previsione e salvataggio aggregato senza dati individuali',async()=>{
  const read = file=>fs.readFileSync(require.resolve('../dist/'+file),'utf8');
  const html = read('index.html');
  const ui = read('auto-currwind.js');
  const nodes = {};
  let blob;
  const data = require('../dist/data/fixtures/nav_2026-08-26.json');
  const ctx = vm.createContext({CurrWind,Blob,URL:{createObjectURL(b){blob=b;return 'blob:test'}},
    setTimeout(){},forecastManualSelection:true,forecastIndex:[],activeForecastPath:'archive',
    forecastContext:require('../dist/data/2026-08-26_ilca_dun_laoghaire_forecast_context.json'),
    measuresDate:data.meta.from,jsonData:data,document:{createElement:()=>({click(){}}),
    getElementById:id=>nodes[id]??={dataset:{}}}});
  vm.runInContext(read('wind-check.js')+'\n'+html.slice(html.indexOf('function activeForecastCard'),html.indexOf('function workflowStepsHTML'))+
    ui.slice(ui.indexOf('function renderOperation('),ui.indexOf('// Poll only')),ctx);
  ctx.renderOperation('forecast');
  assert.match(nodes.operationBody.innerHTML,/id="windCheck"/);
  assert.match(nodes.windCheck.innerHTML,/2\/3 misure/);
  assert.match(nodes.windCheck.innerHTML,/11.7°/);
  assert.match(nodes.windCheck.innerHTML,/8–11/);
  ctx.exportWindCheck();
  const report = JSON.parse(await blob.text());
  assert.equal(report.count,3);
  assert.equal(report.hours.length,2);
  assert.doesNotMatch(JSON.stringify(report),/"coach"|"samples"/);
});
