// Shared logic. Config is stored in the URL hash as base64url JSON.
const TF={
 zips:null,
 async load(){if(!this.zips){const r=await fetch('zips.json');this.zips=await r.json()}return this.zips},
 hav(a,b){const R=3958.8,t=x=>x*Math.PI/180,dl=t(b[0]-a[0]),dn=t(b[1]-a[1]);const h=Math.sin(dl/2)**2+Math.cos(t(a[0]))*Math.cos(t(b[0]))*Math.sin(dn/2)**2;return 2*R*Math.asin(Math.sqrt(h))},
 enc(c){return btoa(unescape(encodeURIComponent(JSON.stringify(c)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')},
 dec(s){s=s.replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';return this.clean(JSON.parse(decodeURIComponent(escape(atob(s)))))},
 // Links can be hand-edited, so force every field to the type we expect before it touches the page.
 clean(c){if(!c||typeof c!=='object')throw new Error('bad config');const num=v=>{const n=+v;return isFinite(n)&&n>=0?n:0},str=(v,max)=>String(v==null?'':v).slice(0,max);
  const o={v:1,name:str(c.name,80)||'This business',base:/^\d{5}$/.test(c.base)?c.base:'',mode:c.mode==='zones'?'zones':'mile',road:c.road==null||c.road===''?1:Math.min(2,Math.max(1,num(c.road)||1)),round:c.round==='cents'?'cents':'dollar',waive:c.waive===true||c.waive===1,min:num(c.min),
   contact:/^https?:\/\//i.test(c.contact||'')?str(c.contact,500):'',sms:str(c.sms,20).replace(/[^\d+]/g,''),email:/^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(c.email||'')?str(c.email,120):'', to:/^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(c.to)||/^[a-f0-9]{16,64}$/i.test(c.to)?str(c.to,120):''};
  if(o.mode==='zones'){o.zones=(Array.isArray(c.zones)?c.zones:[]).map(z=>({to:num(z&&z.to),fee:num(z&&z.fee)})).filter(z=>z.to>0);if(!o.zones.length)throw new Error('no zones')}
  else{o.free=num(c.free);o.rate=num(c.rate);o.max=num(c.max);o.flat=num(c.flat)}
  return o},
 money(n,r){if(r==='dollar')return '$'+Math.round(n);return '$'+(Math.round(n*100)/100).toFixed(2)},
 // returns {miles, fee, outOfRange, zoneLabel}
 quote(c,zip){const z=this.zips;const a=z[c.base],b=z[zip];if(!a)return{error:'base'};if(!b)return{error:'zip'};
  const miles=this.hav(a,b)*(c.road||1),capMi=Math.round(miles*10)/10;let fee,out=false,label='';
  if(c.mode==='zones'){const zs=[...c.zones].sort((x,y)=>x.to-y.to);const hit=zs.find(q=>miles<=q.to);if(!hit){out=true;fee=null}else{fee=hit.fee;const i=zs.indexOf(hit);label=(i?zs[i-1].to:0)+'–'+hit.to+' mi zone'}}
  else{if(c.max&&capMi>c.max){out=true;fee=null}else{fee=(c.flat||0)+Math.max(0,miles-(c.free||0))*(c.rate||0)}}
  if(fee!==null&&c.min)fee=Math.max(fee,c.min);
  if(fee!==null&&c.waive)fee=0;
  if(fee!==null)fee=c.round==='dollar'?Math.round(fee):Math.round(fee*100)/100;
  return{miles,fee,outOfRange:out,zoneLabel:label}}
};

TF.msg=(c,d)=>`Hi ${c.name}! Travel fee quote request.\nName: ${d.name||'(not given)'}\nZIP: ${d.zip}\nEst. distance: ${d.miles.toFixed(1)} mi\nEst. travel fee: ${d.fee===0?"Free":TF.money(d.fee,c.round)}\nPreferred day/time: ${d.when||'(not given)'}\n(This is an estimate from your online calculator; final fee confirmed when booking.)`;
TF.isIOS=()=>/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
TF.smsUrl=(num,body,ios)=>'sms:'+num+(ios?'&':'?')+'body='+encodeURIComponent(body);
TF.mailUrl=(to,subj,body)=>'mailto:'+to+'?subject='+encodeURIComponent(subj)+'&body='+encodeURIComponent(body);
TF.qid=()=>{const a=new Uint8Array(4);crypto.getRandomValues(a);const d=new Date().toISOString().slice(0,10).replace(/-/g,"");return "TFQ-"+d+"-"+[...a].map(x=>x.toString(16).padStart(2,"0")).join("").toUpperCase()};
TF.rules=c=>c.mode==="zones"?{mode:"zones",base_zip:c.base,road_factor:c.road,zones:c.zones.map(z=>({up_to_miles:z.to,fee_usd:Math.round(z.fee)})),minimum_usd:Math.round(c.min||0),waived:!!c.waive}:{mode:"per_mile",base_zip:c.base,road_factor:c.road,flat_usd:Math.round(c.flat||0),free_miles:c.free||0,per_mile_usd:c.rate||0,max_miles:c.max||null,minimum_usd:Math.round(c.min||0),waived:!!c.waive};
TF.record=(c,d)=>({type:"travel_fee_quote",version:1,quote_id:d.id,business:c.name,client_email:d.email,zip:d.zip,miles:Math.round(d.miles*10)/10,fee_usd:Math.round(d.fee),currency:"USD",rounding:"whole_dollar",is_estimate:true,rules:TF.rules(c),verify_url:d.verify,created_at:d.at});
TF.plain=r=>["TRAVEL FEE QUOTE","Quote ID: "+r.quote_id,"Business: "+r.business,"Client email: "+r.client_email,"Client ZIP: "+r.zip,"Distance: "+r.miles+" mi","Travel fee: $"+r.fee_usd+" USD (whole dollars, estimate)","Created: "+r.created_at,"Verify: "+r.verify_url].join("\n");
