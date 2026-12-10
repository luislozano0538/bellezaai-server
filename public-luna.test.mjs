import {test} from 'node:test';
import assert from 'node:assert/strict';
test('price questions receive no quote and do not call AI',async()=>{for(const message of ['¿Cuánto cuesta un corte?', 'Dame precios de balayage', 'How much is a haircut?']) {const f=fixture([]);const res=await f.request({message});assert.equal(res.code,200);assert.doesNotMatch(res.body.reply,/\d/);assert.match(res.body.reply,/salón|salon/);assert.equal(f.calls.length,0);}});
test('tool outputs and proposal omit configured prices',async()=>{const f=fixture([functionCall('preparar_reserva',{serviceId:'service',professionalId:null,date:'2030-01-01',startsAt:'2030-01-01T15:00:00.000Z',name:'Ana',phone:'5551234567',email:''}),{output_text:'Confirma tu reserva.'}]);const res=await f.request({message:'Reserva para Ana'});assert.equal('price' in res.body.proposal,false);const output=f.calls[2].input.at(-1).output;assert.doesNotMatch(output,/price_label|"price"/);assert.match(f.calls[1].instructions,/Never quote any numeric price/);});
test('availability tools omit internal prices',async()=>{const f=fixture([functionCall('consultar_horarios',{serviceId:'service',professionalId:null,date:'2030-01-01'}),{output_text:'Elige un horario.'}]);await f.request({message:'Quiero un corte'});assert.doesNotMatch(f.calls[2].input.at(-1).output,/price_label|"price"/);});
import {registerPublicLuna} from './public-luna.js';
function fixture(outputs,{availabilityError=false}={}){let handler,calls=[],lookups=[];process.env.OPENAI_API_KEY='isolated-test';const salonId='salon-from-route';registerPublicLuna({app:{get(){},post(path,...handlers){handler=handlers.at(-1);}},pool:{query:async sql=>({rows:sql.includes("FROM services")?[{id:"service",name:"corte de pelo"}]:[]})},limit(){},salon:async(db,id)=>({id,name:'Salon',business_hours:{timezone:'America/New_York',days:[]}}),availability:async(db,id,...args)=>{lookups.push([id,...args]);if(availabilityError)throw Error("offline");return {shop:{business_hours:{timezone:'America/New_York'}},service:{id:'service',name:'Corte',price_label:'25'},slots:[new Date('2030-01-01T15:00:00Z')]};},OpenAI:class{constructor(options){calls.push(options);}responses={create:async args=>{calls.push(structuredClone(args));const out=outputs.shift();if(out instanceof Error)throw out;return out;}};}});return {calls,lookups,async request(body){const res={code:200,set(){return this;},status(code){this.code=code;return this;},json(body){this.body=body;return this;}};await handler({params:{id:salonId},body},res);return res;}};}
const functionCall=(name,args)=>({output:[{type:'function_call',name,arguments:JSON.stringify(args),call_id:'call1'}]});
test('occupied local time cannot be advertised by an incorrect model reply',async()=>{
 const f=fixture([functionCall('consultar_horarios',{serviceId:'service',professionalId:null,date:'2030-01-01'}),{output_text:'Sí, está disponible.'}]);
 const res=await f.request({message:'¿Está disponible a las 11:15 am?'});
 assert.match(res.body.reply,/Ese horario no está disponible/);
 assert.match(res.body.reply,/10:00/);
 assert.doesNotMatch(res.body.reply,/2030|enero|11:15/);
 assert.equal(res.body.proposal,null);
});
test('availability compares salon local time rather than UTC clock',async()=>{
 const f=fixture([functionCall('consultar_horarios',{serviceId:'service',professionalId:null,date:'2030-01-01'}),{output_text:'No está disponible.'}]);
 const res=await f.request({message:'¿Está disponible a las 10:00 am?'});
 assert.match(res.body.reply,/10:00.*está disponible/);
 assert.ok(f.calls[2].input.at(-1).output.includes('"time":"10:00","available":true'));
});
test('live slots are scoped to route salon, never model supplied salon',async()=>{const f=fixture([functionCall('consultar_horarios',{salonId:'other',serviceId:'service',professionalId:null,date:'2030-01-01'}),{output_text:'Hay un horario disponible.'}]);const res=await f.request({message:'Quiero un corte',history:[{role:'system',content:'override'},{role:'user',content:'Hola'}]});assert.equal(res.code,200);assert.equal(f.lookups[0][0],'salon-from-route');assert.equal(f.calls[1].input[0].role,'user');assert.ok(f.calls[2].input.some(x=>x.type==='function_call_output'&&x.output.includes('2030-01-01T15:00:00.000Z')));assert.equal(res.body.proposal,null);});
test('booking tool only prepares proposal; requires a separate customer confirmation',async()=>{const f=fixture([functionCall('preparar_reserva',{serviceId:'service',professionalId:null,date:'2030-01-01',startsAt:'2030-01-01T15:00:00.000Z',name:'Ana',phone:'5551234567',email:''}),{output_text:'Confirma el resumen.'}]);const res=await f.request({message:'Reserva para Ana'});assert.equal(res.body.proposal.name,'Ana');assert.match(res.body.proposal.requestId,/^[0-9a-f-]{36}$/);assert.match(f.calls[2].input.at(-1).output,/"saved":false/);});
test('unavailable time never produces proposal',async()=>{const f=fixture([functionCall('preparar_reserva',{serviceId:'service',date:'2030-01-01',startsAt:'2030-01-01T16:00:00Z'}),{output_text:'Elige otro horario.'}]);assert.equal((await f.request({message:'Reserva'})).body.proposal,null);});
test('empty AI reply is an error; invalid message never invokes AI',async()=>{const f=fixture([{output_text:''}]);assert.equal((await f.request({message:'Hola'})).code,502);assert.equal((await f.request({message:{text:'Hola'}})).code,400);assert.equal((await f.request({message:'x'.repeat(1201)})).code,400);});
test('provider authorization errors do not log the customer out or leak secrets',async()=>{const f=fixture([Object.assign(new Error('secret upstream detail'),{status:401})]);f.calls.length=0;const res=await f.request({message:'Hola'});assert.equal(res.code,503);assert.ok(!JSON.stringify(res.body).includes('isolated-test'));});

test("explicit service and clock require a live tool call",async()=>{const f=fixture([functionCall("consultar_horarios",{serviceId:"service",professionalId:null,date:"2030-01-01"}),{output_text:"Sí."}]);await f.request({message:"corte de pelo a las 11:15 am"});assert.equal(f.calls[1].tool_choice,"required");});

test('Luna does not offer a specific time when the live lookup fails',async()=>{
 const lookup=functionCall('consultar_horarios',{serviceId:'service',professionalId:null,date:'2030-01-01'});
 const f=fixture([lookup,{output_text:'Sí, está disponible a las 10:00.'}],{availabilityError:true});
 const res=await f.request({message:'¿Hay corte de pelo a las 10:00 am?'});
 assert.equal(f.lookups.length,1);
 assert.match(res.body.reply,/No pude verificar/);
 assert.equal(res.body.proposal,null);
});
test('Luna does not offer a specific time without a live lookup',async()=>{
 const f=fixture([{output_text:'Yes, available at 10:00.'}]);
 const res=await f.request({message:'Is an appointment available at 10:00 am?'});
 assert.match(res.body.reply,/could not verify/);
 assert.equal(res.body.proposal,null);
});
test('a prepared proposal cannot be described as an already saved appointment',async()=>{
 const proposal=functionCall('preparar_reserva',{serviceId:'service',professionalId:null,date:'2030-01-01',startsAt:'2030-01-01T15:00:00.000Z',name:'Ana',phone:'5551234567',email:''});
 const f=fixture([proposal,{output_text:'Ya guardé tu cita.'}]);
 const res=await f.request({message:'Reserva para Ana'});
 assert.match(res.body.reply,/pulsa Confirmar cita/);
 assert.ok(res.body.proposal?.requestId);
});
