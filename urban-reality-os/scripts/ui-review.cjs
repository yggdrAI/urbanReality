const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright')
const fs=require('node:fs')
const dir='docs/ui-review/'
fs.mkdirSync(dir,{recursive:true})
;(async()=>{
 const browser=await chromium.launch({args:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--ignore-gpu-blocklist']})
 const p=await browser.newPage({viewport:{width:1440,height:900}})
 p.setDefaultTimeout(30000)
 const btn=name=>p.getByRole('button',{name,exact:true}).first()
 const click=async name=>{console.log('Click',name);await btn(name).click()}
 const scope=process.argv[2]
 const shot=async name=>{
   await p.waitForTimeout(850)
   console.log(name,await p.locator('.os-panel,.os-nav,.os-body,.os-clock,.sim-command-bar').evaluateAll(els=>els.filter(e=>e.scrollWidth>e.clientWidth+3).map(e=>[e.className,e.scrollWidth,e.clientWidth])))
   await p.screenshot({path:dir+name+'.png',timeout:30000})
 }
 p.on('pageerror',e=>{console.log(e.stack?.slice(0,380));process.exitCode=1})
 try{
 await p.goto('http://127.0.0.1:5173/',{waitUntil:'domcontentloaded',timeout:60000})
 await p.getByText(/skip intro/i).first().click({timeout:4000}).catch(()=>{})
 await btn('Open navigation').waitFor({timeout:45000})
 await p.waitForTimeout(4000)
 if(!scope||scope==='map'){
 await shot('map')
 await click('Open navigation');await shot('menu')
 for(const b of ['Minimize','Restore','Expand','Collapse','Close panel','Views'])await click(b)
 await shot('views')
 await click('Layers');await shot('layers');await click('Close panel')
 await click('Fly Through');await click('Pause');await shot('tour');await click('Resume');await click('Exit tour')
 }
 if(!scope||scope==='sim'){
 await click('Simulation');await p.waitForTimeout(4000);await shot('build')
 await click('Step forward');await click('Step back');await click('Play');await click('Pause');await click('Reset clock')
 await p.setViewportSize({width:390,height:844});await shot('mobile-build')
 await click('Exit simulation')
 }
 if(!scope||scope==='air'){
 await p.setViewportSize({width:390,height:844});await shot('mobile-map');await click('Layers');await shot('mobile-layers');await click('Close panel')
 await p.setViewportSize({width:820,height:1040});await click('AQI');await shot('tablet-air')
 await p.setViewportSize({width:1440,height:900});await shot('network')
 await click('Station')
 const station=p.getByLabel('Monitoring station',{exact:true})
 await station.locator('option').nth(1).waitFor({state:'attached',timeout:40000})
 await station.selectOption({index:1})
 await p.waitForTimeout(5000);await shot('station')
 await click('Forecast');await click('+3h');await shot('forecast')
 await p.setViewportSize({width:390,height:844});await shot('mobile-forecast')
 await click('Insights');await shot('mobile-insights')
 }
 }catch(e){console.log(e.message.slice(0,800));await shot('error');process.exitCode=1}
 finally{await browser.close()}
})()