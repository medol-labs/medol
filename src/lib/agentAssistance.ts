import type {EmModel} from './model';
import {allContextSlices} from './dslParser';
type Binding = {kind:'query'|'command';context:string;element:string;confirmation:'required'|'none';fields?:string[]};
export interface AgentAssistanceContract {
 context: 'AgentAssistance';
 assistants: Array<{name:string;mode:'chat'|'operator'|'bi';definition?:'business-model'|'custom';bindings:Binding[]}>;
 candidates: Binding[];
 knowledge: Array<{reference:string;state?:string; elements:string[]; flow:string[]; rules:string[]; specs:Array<{scenario:string;details:Record<string,string>}>}>;
}
export function resolveAgentAssistance(model:EmModel):AgentAssistanceContract|undefined {
 const imports=model.capabilityImports?.filter(i=>i.name==='AgentAssistance') ?? [];
 if(!imports.length)return undefined;
 const extensions=model.capabilityExtensions.filter(e=>imports.some(i=>e.target===i.name || e.target===i.alias));
 const providers=extensions.flatMap(e=>e.providers);
 const assistants:AgentAssistanceContract['assistants']=[];
 const candidates: Binding[]=[];
 const knowledge:AgentAssistanceContract['knowledge']=[];
 for(const p of providers.filter(p=>p.kind==='assistant')) {
  const {name,mode}=p.mappings;
  if(p.source || Object.keys(p.mappings).some(k=>!['name','mode'].includes(k)) || !name || (mode && !['chat','operator','bi'].includes(mode)))throw new Error('Invalid assistant declaration.');
  if(assistants.some(a=>a.name===name))throw new Error(`Duplicate assistant ${name}`);
  if (!mode) {
   const builtin=name==='BusinessModelAssistant';
   assistants.push({name,definition:builtin?'business-model':'custom',mode:builtin?'chat':'operator',bindings:[]});
  } else assistants.push({name,mode:mode as 'chat'|'operator'|'bi',bindings:[]});
 }
 const contexts=new Set<string>();
 for(const p of providers.filter(p=>p.kind!=='assistant')) {
  if(p.kind==='modelKnowledge') {
   const name=p.source;
   const ctx=model.contexts.find(c=>c.name===name);
   if(!name || !ctx || contexts.has(name) || Object.keys(p.mappings).length || !assistants.some(a=>a.definition==='business-model')) throw new Error('modelKnowledge requires a unique modeled context and BusinessModelAssistant.');
   contexts.add(name);
   const slices=allContextSlices(ctx);
   const labels=new Map(slices.flatMap(s=>s.elements.map(e=>[e.id,`${ctx.name}.${s.name}.${e.name}`] as const)));
   for(const s of slices) {
    const ids=new Set(s.elements.map(e=>e.id));
    knowledge.push({reference:`${ctx.name}.${s.name}`,state:s.resultingState,elements:s.elements.map(e=>`${e.kind}: ${e.name}`),
     specs:s.elements.filter(e=>e.kind==='gwt').map(e=>({scenario:e.name,details:e.metadata??{}})),
     rules:s.elements.flatMap(e=>Object.entries(e.metadata??{}).filter(([key])=>/^condition\d*$/.test(key)).map(([,value])=>e.name+': '+value)),
     flow:[...(s.reactions??[]).map(r=>'reacts to '+r.event),...model.edges.filter(e=>ids.has(e.source)&&labels.has(e.target)).map(e=>`${labels.get(e.source)} --${e.label??'references'}--> ${labels.get(e.target)}`)]});
   }
   continue;
  }
  if(!['agentQuery','agentCommand'].includes(p.kind) || !p.source)throw new Error('Agent binding requires query/command from Context.Element.');
  if(Object.keys(p.mappings).some(k=>!['assistant','confirmation'].includes(k)))throw new Error('Unknown agent binding policy.');
  const assistant=assistants.find(a=>a.name===p.mappings.assistant);
  if(p.mappings.assistant && (!assistant || assistant.definition))throw new Error('Per-assistant bindings require a declared legacy mode assistant.');
  const matches=model.contexts.flatMap(c=>allContextSlices(c).flatMap(s=>s.elements.filter(e=>e.kind===(p.kind==='agentQuery'?'readmodel':'command') && `${c.name}.${e.name}`===p.source).map(e=>({context:c.name,element:e.name,...(!assistant && e.kind==='readmodel'?{fields:e.fields.filter(f=>!f.attributes.includes('technical')).map(f=>f.name)}:{})}))));
  if(matches.length!==1)throw new Error(`Agent binding ${p.source} must resolve to one modeled ${p.kind}.`);
  const confirmation=p.mappings.confirmation ?? (p.kind==='agentCommand'?'required':'none');
  if(!['required','none'].includes(confirmation) || (p.kind==='agentCommand' && ((assistant && assistant.mode!=='operator') || confirmation!=='required')))throw new Error('Agent commands require operator mode and mandatory confirmation.');
  const target=assistant?.bindings ?? candidates;
  if(target.some(b=>b.kind===(p.kind==='agentCommand'?'command':'query') && `${b.context}.${b.element}`===p.source))throw new Error('Duplicate agent binding.');
  target.push({kind:p.kind==='agentCommand'?'command':'query',...matches[0],confirmation:confirmation as 'required'|'none'});
 }
 return {context:'AgentAssistance',assistants,candidates,knowledge};
}
