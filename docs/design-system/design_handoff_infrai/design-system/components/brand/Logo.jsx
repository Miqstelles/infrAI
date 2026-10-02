import React from 'react';
let _n=0;
export function Logo({variant='full',tone='default',size=32,highlightAI=true,style}){
  const id=React.useMemo(()=>'infrai-m'+(++_n),[]);
  const c=tone==='inverse'?{mark:'var(--brand-on-dark)',ink:'#FFFFFF',ai:'var(--brand-on-dark)'}
    :tone==='mono'?{mark:'currentColor',ink:'currentColor',ai:'currentColor'}
    :{mark:'var(--brand)',ink:'var(--text-primary)',ai:'var(--brand)'};
  const mark=(
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" style={{flex:'none',color:c.mark,display:'block'}}>
      <defs><mask id={id}><rect width="64" height="64" fill="#fff"/><rect x="4" y="33" width="56" height="3.5" fill="#000"/><rect x="4" y="41" width="56" height="3.5" fill="#000"/></mask></defs>
      <g mask={'url(#'+id+')'} fill="currentColor"><circle cx="22" cy="32" r="12"/><circle cx="37" cy="25" r="15"/><rect x="6" y="32" width="52" height="18" rx="9"/></g>
    </svg>);
  if(variant==='mark') return <span role="img" aria-label="infrAI" style={{display:'inline-flex',...style}}>{mark}</span>;
  return (
    <span role="img" aria-label="infrAI" style={{display:'inline-flex',alignItems:'center',gap:size*0.22,...style}}>
      {mark}
      <span style={{fontFamily:'var(--font-display)',fontWeight:600,fontSize:size*0.72,letterSpacing:'-0.035em',lineHeight:1,color:c.ink}}>
        infr<span style={{color:highlightAI?c.ai:c.ink,fontWeight:tone==='mono'&&highlightAI?700:600}}>AI</span>
      </span>
    </span>);
}
