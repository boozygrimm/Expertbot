// Offline tool dispatch contract. No model, filesystem tool or production credentials.
import assert from 'node:assert/strict';
import {Agent} from '@earendil-works/pi-agent-core';
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai';

const model = {id:'fixture', name:'fixture', api:'fixture', provider:'fixture', input:['text'], reasoning:false};
for (const [name, args, expected] of [['lookup',{id:1},true],['shell',{},false],['lookup',{id:2},false]]) {
  let rounds = 0, executions = 0;
  const agent = new Agent({
    initialState:{model, tools:[{
      name:'lookup', label:'Lookup', description:'Read one synthetic receipt',
      parameters:{type:'object',properties:{id:{type:'integer',enum:[1]}},required:['id'],additionalProperties:false},
      execute:async (_id, input) => {
        executions++;
        assert.deepEqual(input,{id:1});
        return {content:[{type:'text',text:'receipt: ok'}],details:{}};
      },
    }]},
    streamFn:()=>{
      if (++rounds > 2) throw Error('turn budget');
      const content = rounds===1 ? [{type:'toolCall',id:'fixture-1',name,arguments:args}] : [{type:'text',text:'end'}];
      const stopReason = rounds===1 ? 'toolUse' : 'stop';
      const message = {role:'assistant',content,stopReason,api:model.api,provider:model.provider,model:model.id,
        timestamp:Date.now(),usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0}};
      const stream=createAssistantMessageEventStream();
      stream.push({type:'start',partial:message});
      stream.push({type:'done',reason:stopReason,message});
      return stream;
    },
  });
  await agent.prompt('fixture');
  const results=agent.state.messages.filter(m=>m.role==='toolResult');
  assert.equal(results.length,1);
  assert.equal(results[0].isError,!expected);
  assert.equal(executions,Number(expected));
  assert.equal(rounds,2);
  console.log(name,args, {rounds,executions,rejected:results[0].isError});
}

import {groqProvider} from '@earendil-works/pi-ai/providers/groq';
import {googleProvider} from '@earendil-works/pi-ai/providers/google';
import {openrouterProvider} from '@earendil-works/pi-ai/providers/openrouter';
import {cloudflareWorkersAIProvider} from '@earendil-works/pi-ai/providers/cloudflare-workers-ai';
for (const factory of [groqProvider,googleProvider,openrouterProvider,cloudflareWorkersAIProvider]) {
  const adapter=factory();
  const ids=adapter.getModels().map(m=>m.id);
  assert.ok(ids.length);
  console.log(factory.name, ids.length, ids.filter(id=>['openai/gpt-oss-20b','openai/gpt-oss-120b','gemini-3-flash-preview','google/gemma-4-26b-a4b-it:free','@cf/meta/llama-3.3-70b-instruct-fp8-fast'].includes(id)));
}
