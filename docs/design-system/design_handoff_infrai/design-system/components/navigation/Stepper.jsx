import React from 'react';
function Icon({name,size}){return React.createElement('i',{className:'icon-'+name,'aria-hidden':true,style:{fontSize:size||16,lineHeight:1,display:'inline-flex'}});}

export function Stepper({steps=[],current=0,style}){
  return (
    <ol style={{display:'flex',alignItems:'center',gap:10,listStyle:'none',margin:0,padding:0,...style}}>
      {steps.map((s,i)=>{const done=i<current,on=i===current;return (
        <li key={i} style={{display:'flex',alignItems:'center',gap:10,flex:i<steps.length-1?1:'none',minWidth:0}}>
          <span style={{width:24,height:24,flex:'none',borderRadius:'50%',display:'inline-flex',alignItems:'center',justifyContent:'center',fontSize:12,fontWeight:600,
            background:done?'var(--brand)':on?'var(--surface-inverse)':'var(--surface-card)',color:done||on?'#fff':'var(--text-muted)',border:done||on?'none':'1px solid var(--border-default)'}}>
            {done?<Icon name="check" size={13}/>:i+1}</span>
          <span style={{fontSize:13,fontWeight:on?600:500,color:on?'var(--text-primary)':'var(--text-secondary)',whiteSpace:'nowrap'}}>{s}</span>
          {i<steps.length-1&&<span style={{flex:1,height:1,minWidth:16,background:done?'var(--brand)':'var(--border-default)'}}/>}
        </li>);})}
    </ol>);
}
