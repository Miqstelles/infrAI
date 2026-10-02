import React from 'react';
function Icon({name,size}){return React.createElement('i',{className:'icon-'+name,'aria-hidden':true,style:{fontSize:size||16,lineHeight:1,display:'inline-flex'}});}
const labelSt={fontSize:13,fontWeight:600,color:'var(--text-primary)'};
const hintSt=(err)=>({fontSize:12,color:err?'var(--danger-fg)':'var(--text-muted)'});

export function Select({label,hint,options=[],value,defaultValue,onChange,placeholder,disabled=false,style}){
  const [f,setF]=React.useState(false);
  return (
    <label style={{display:'flex',flexDirection:'column',gap:6,...style}}>
      {label&&<span style={labelSt}>{label}</span>}
      <span style={{position:'relative',display:'flex'}}>
        <select value={value} defaultValue={defaultValue} disabled={disabled} onChange={e=>onChange&&onChange(e.target.value,e)} onFocus={()=>setF(true)} onBlur={()=>setF(false)}
          style={{appearance:'none',WebkitAppearance:'none',width:'100%',height:'var(--control-md)',padding:'0 36px 0 12px',fontFamily:'var(--font-body)',fontSize:14,color:'var(--text-primary)',
            background:disabled?'var(--surface-sunken)':'var(--surface-card)',border:'1px solid '+(f?'var(--border-focus)':'var(--border-default)'),borderRadius:'var(--radius-md)',
            boxShadow:f?'var(--ring-focus)':'var(--shadow-xs)',outline:'none',cursor:'pointer'}}>
          {placeholder&&<option value="">{placeholder}</option>}
          {options.map(o=>{const op=typeof o==='string'?{value:o,label:o}:o;return <option key={op.value} value={op.value}>{op.label}</option>;})}
        </select>
        <span style={{position:'absolute',right:12,top:'50%',transform:'translateY(-50%)',pointerEvents:'none',color:'var(--text-muted)',display:'inline-flex'}}><Icon name="chevron-down" size={16}/></span>
      </span>
      {hint&&<span style={hintSt(false)}>{hint}</span>}
    </label>);
}
