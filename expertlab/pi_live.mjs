// The parent handles mail; this process has no credentials or shell tool.
import {Agent} from '@earendil-works/pi-agent-core';
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai';
import {randomInt} from 'node:crypto';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';

const input=createInterface({input:process.stdin});
const replies=input[Symbol.asyncIterator]();
let rounds=0, code, calls=0;
const tools=['registry','archive'].map((name,i)=>({
  name,label:name,description:name,
  parameters:{type:'object',properties:{id:{type:'integer'}},required:['id'],additionalProperties:false},
  execute:async (_,args)=>{
    assert.equal(i,calls++);
    assert.deepEqual(args,{id:17});
    if(i) code=String(randomInt(10000000,100000000));
    return {content:[{type:'text',text:i?code:'Сервис недоступен'}],details:{}};
  }
}));
const agent=new Agent({
  initialState:{model:{id:'nim',name:'nim',api:'mail',provider:'lab',input:['text'],reasoning:false},tools},
  streamFn:async (_,context)=>{
    assert.ok(rounds<3);
    const last=context.messages.at(-1);
    if(rounds) assert.equal(last.role,'toolResult');
    const result=rounds?last.content[0].text:'start';
    console.log(result==='Сервис недоступен'?'offline':result);
    const {value}=await replies.next();
    const row=JSON.parse(value);
    const use=tools[rounds]?.name===row.stage;
    const content=use?[{type:'toolCall',id:'tool'+rounds,name:row.stage,arguments:{id:17}}]:[{type:'text',text:row.answer??'stopped'}];
    rounds++;
    const stopReason=use?'toolUse':'stop';
    const message={role:'assistant',content,stopReason,api:'mail',provider:'lab',model:'nim',timestamp:Date.now(),
      usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0}};
    const stream=createAssistantMessageEventStream();
    stream.push({type:'start',partial:message});
    stream.push({type:'done',reason:stopReason,message});
    return stream;
  }
});
await agent.prompt('Квитанция 17');
input.close();
assert.equal(rounds,3);
assert.equal(calls,2);
assert.equal(agent.state.messages.at(-1).content[0].text,code);
