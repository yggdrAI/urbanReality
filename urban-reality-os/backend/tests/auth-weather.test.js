import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import auth from '../routes/authRoutes.js';
import weather from '../routes/weather.js';

let server, base;
const client = global.fetch;
before(async()=>{
  const app=express();
  app.use(express.json());
  app.use('/auth',auth);
  app.use('/weather',weather);
  server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  base='http://127.0.0.1:'+server.address().port;
});
after(()=>server.close());
function post(route,body){
  return client(base+'/auth/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
}
test('empty login and empty reset payload do not create a session',async()=>{
  assert.equal((await post('login',{})).status,400);
  assert.equal((await post('reset-password',{})).status,400);
});
test('login checks password against a local fixture and omits password fields',async t=>{
  process.env.JWT_SECRET='test-only-fixture';
  const email='fixture@example.invalid';
  const password=await bcrypt.hash('fixture-pass',4);
  t.mock.method(User,'findOne',async()=>({_id:'fixture',email,password}));
  assert.equal((await post('login',{email,password:'incorrect'})).status,400);
  const data=await (await post('login',{email,password:'fixture-pass'})).json();
  assert.ok(data.token);
  assert.equal(data.user.email,email);
  assert.ok(!('password' in data.user));
});
test('weather validation rejects invalid coordinates and unsupported products',async()=>{
  assert.equal((await client(base+'/weather/weather?lat=94&lon=0')).status,400);
  assert.equal((await client(base+'/weather/invalid?lat=0&lon=0')).status,400);
});
test('weather requests share concurrent work and cache only success',async t=>{
  process.env.OPENWEATHER_API_KEY='fixture';
  let calls=0;
  t.mock.method(global,'fetch',async()=>{
    calls++;
    if(calls===1)return new Response('',{status:503});
    await new Promise(resolve=>setTimeout(resolve,40));
    return Response.json({main:{temp:18}});
  });
  const url=base+'/weather/weather?lat=14&lon=19';
  assert.equal((await client(url)).status,502);
  const responses=await Promise.all([client(url),client(url)]);
  assert.ok(responses.every(r=>r.ok));
  assert.equal((await client(url)).headers.get('x-data-cache'),'hit');
  assert.equal(calls,2);
});
