import React,{useEffect,useMemo,useState}from'react';
import{ArrowRight,BookOpen,CalendarDays,Check,Clock,Heart,MapPin,Plus,Search,Shield,Users,X,Utensils,UserCheck,Star,Sparkles,Flame}from'lucide-react';
import'./foodbuddy.css';
import{API_BASE}from'./api.js';
import{BIRYANI_IMAGE,fallbackFoodImage}from'./food-images.js';

const API=API_BASE;
const Icon=({as:C,size=16})=><C size={size} strokeWidth={1.8}/>;
const INTERESTS=['movies','music','travel','food','cricket','coding','books','hiking','gaming','art','photography','fitness','dance','theatre'];
const CUISINES=['All','North Indian','South Indian','Italian','Chinese','Any cuisine'];
const DATES=['All dates','Today','Tomorrow'];
const TABLE_IMAGES={
  north:'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=1000&q=85',
  south:'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?auto=format&fit=crop&w=1000&q=85',
  italian:'https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=1000&q=85',
  chinese:'https://images.unsplash.com/photo-1563241527-3004b7be0ffd?auto=format&fit=crop&w=1000&q=85',
  snack:'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=1000&q=85'
};
const DEPTS=['Computer Science','Mechanical','Civil','Electronics','Chemical','Biotechnology','MBA','Law','Design'];
const tableImage=session=>{
  if(session.restaurantDetails?.imageUrl)return session.restaurantDetails.imageUrl;
  const cuisine=(session.cuisine||'').toLowerCase();
  if(cuisine.includes('south'))return TABLE_IMAGES.south;
  if(cuisine.includes('italian'))return TABLE_IMAGES.italian;
  if(cuisine.includes('chinese'))return TABLE_IMAGES.chinese;
  if(cuisine.includes('snack'))return TABLE_IMAGES.snack;
  if(cuisine.includes('north')||cuisine.includes('indian'))return TABLE_IMAGES.north;
  return BIRYANI_IMAGE;
};

export default function FoodBuddy({profile,notify,token}){
  const [sessions,setSessions]=useState([]);
  const [mySessions,setMySessions]=useState([]);
  const [myWaitlist,setMyWaitlist]=useState([]);
  const [connections,setConnections]=useState([]);
  const [connectionToInvite,setConnectionToInvite]=useState('');
  const [tab,setTab]=useState('discover');
  const [query,setQuery]=useState('');
  const [cuisineFilter,setCuisineFilter]=useState('All');
  const [dateFilter,setDateFilter]=useState('All dates');
  const [interestFilter,setInterestFilter]=useState('');
  const [openSeatsOnly,setOpenSeatsOnly]=useState(false);
  const [sortBy,setSortBy]=useState('recommended');
  const [modal,setModal]=useState('');
  const [busy,setBusy]=useState(false);
  const [msg,setMsg]=useState('');
  const [loading,setLoading]=useState(true);
  const [loadError,setLoadError]=useState('');
  const [reloadCount,setReloadCount]=useState(0);

  useEffect(()=>{
    let active=true;
    const load=async()=>{
      setLoading(true);
      try{
        const headers={Authorization:`Bearer ${token}`};
        const [sr,cr]=await Promise.all([fetch(API+'/sessions',{headers}),fetch(API+'/connections',{headers})]);
        const [ss,cc]=await Promise.all([sr.json(),cr.json()]);
        if(!sr.ok||!cr.ok)throw new Error(ss.error||cc.error||'Could not load Food Buddy data.');
        if(!active)return;
        setSessions(ss);setConnections(cc);setMySessions(ss.filter(s=>s.viewerMember||s.viewerHost).map(s=>s.id));setMyWaitlist(ss.filter(s=>s.viewerWaitlisted).map(s=>s.id));setLoadError('');
      }catch(error){
        if(!active)return;
        setLoadError(error.message||'Could not load Food Buddy data.');
        notify(error.message||'Could not load Food Buddy data.');
      }finally{if(active)setLoading(false);}
    };
    load();
    return()=>{active=false;};
  },[token,reloadCount]);

  // Suggestion score: shared interests + same year/dept
  function score(s){
    if(!s.interests)return 0;
    const shared=s.interests.filter(i=>(profile.interests||[]).includes(i)).length;
    const deptMatch=profile.department&&s.department===profile.department?2:0;
    return shared*3+deptMatch;
  }

  const open=sessions.filter(s=>s.status==='open');
  const visible=sessions.filter(s=>s.status==='open');
  const availableInterests=useMemo(()=>[...new Set(open.flatMap(s=>s.interests||[]))].sort(),[sessions]);
  const suggested=useMemo(()=>open.filter(s=>!mySessions.includes(s.id)&&s.people<s.capacity).sort((a,b)=>score(b)-score(a)).slice(0,3),[sessions,mySessions,profile]);
  const discover=useMemo(()=>{
    const filtered=visible.filter(s=>{
      const q=query.trim().toLowerCase();
      const searchable=[s.title,s.restaurant,s.cuisine,...(s.restaurantDetails?.cuisines||[]),s.tag,s.department,s.host,...(s.interests||[])].filter(Boolean).join(' ').toLowerCase();
      const matchQ=searchable.includes(q);
      const matchC=cuisineFilter==='All'||s.cuisine===cuisineFilter||(s.restaurantDetails?.cuisines||[]).includes(cuisineFilter);
      const matchInterest=!interestFilter||(s.interests||[]).includes(interestFilter);
      const date=(s.date||s.time||'').toLowerCase();
      const matchDate=dateFilter==='All dates'||date.startsWith(dateFilter.toLowerCase());
      const matchSeats=!openSeatsOnly||(s.status==='open'&&s.people<s.capacity);
      return matchQ&&matchC&&matchInterest&&matchDate&&matchSeats;
    });
    if(sortBy==='recommended')filtered.sort((a,b)=>score(b)-score(a));
    if(sortBy==='budget')filtered.sort((a,b)=>Number(a.budget)-Number(b.budget));
    if(sortBy==='seats')filtered.sort((a,b)=>(b.capacity-b.people)-(a.capacity-a.people));
    if(sortBy==='people')filtered.sort((a,b)=>b.people-a.people);
    return filtered;
  },[sessions,query,cuisineFilter,dateFilter,interestFilter,openSeatsOnly,sortBy,profile]);
  const myTables=sessions.filter(s=>mySessions.includes(s.id));
  const waitlistTables=sessions.filter(s=>myWaitlist.includes(s.id));

  async function joinTable(s){
    if(mySessions.includes(s.id))return notify('You are already at this table.');
    if(myWaitlist.includes(s.id))return notify('You are already on the waitlist.');
    setBusy(true);
    try{
      const res=await fetch(API+`/sessions/${s.id}/join`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({})});
      const data=await res.json();
      if(!res.ok)return notify(data.error||'Could not join.');
      if(data.waitlisted){
        setMyWaitlist(w=>[...w,s.id]);
        setSessions(ss=>ss.map(x=>x.id===s.id?data:x));
        notify('Table is full — you joined the waitlist!');
      } else {
        setMySessions(m=>[...m,s.id]);
        setSessions(ss=>ss.map(x=>x.id===s.id?data:x));
        notify('You\'re in! See you at the table.');
      }
    }catch(error){
      notify(error.message||'Could not join the table.');
    }finally{setBusy(false);}
  }

  async function leaveTable(s){
    setBusy(true);
    try{
      const res=await fetch(API+`/sessions/${s.id}/leave`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({})});
      const data=await res.json();if(!res.ok)throw new Error(data.error||'Could not leave the table.');
      setSessions(ss=>ss.map(x=>x.id===s.id?data:x));setMySessions(m=>m.filter(x=>x!==s.id));setMyWaitlist(w=>w.filter(x=>x!==s.id));notify('You left the table.');
    }catch(error){notify(error.message);}finally{setBusy(false);}
  }

  async function closeTable(s){
    setBusy(true);
    try{
      const res=await fetch(API+`/sessions/${s.id}/close`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({})});
      const data=await res.json();if(!res.ok)throw new Error(data.error||'Could not close the table.');setSessions(ss=>ss.map(x=>x.id===s.id?data:x));notify('Table closed. No new members can join.');
    }catch(error){notify(error.message);}finally{setBusy(false);}
  }

  async function cancelTable(s){
    setBusy(true);
    try{
      const res=await fetch(API+`/sessions/${s.id}/cancel`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({})});
      const data=await res.json();if(!res.ok)throw new Error(data.error||'Could not cancel the table.');setSessions(ss=>ss.map(x=>x.id===s.id?data:x));notify('Table cancelled.');
    }catch(error){notify(error.message);}finally{setBusy(false);}
  }

  async function eatAgain(s){
    setBusy(true);
    try{
      const res=await fetch(API+`/sessions/${s.id}/eatagain`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({})});
      const data=await res.json();if(!res.ok)throw new Error(data.error||'Could not save connections.');setConnections(data.connections);notify('Connections saved.');
    }catch(error){notify(error.message);}finally{setBusy(false);}
  }

  async function createTable(data){
    setBusy(true);
    try{
      const res=await fetch(API+'/sessions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify(data)});
      const s=await res.json();if(!res.ok)throw new Error(s.error||'Could not create table.');setSessions(ss=>[s,...ss.filter(x=>x.id!==s.id)]);setMySessions(m=>[...new Set([...m,s.id])]);setModal('');notify('Your table is open! Share it with your campus.');
    }catch(error){notify(error.message);}finally{setBusy(false);}
  }

  const tabs=[
    {id:'discover',label:'Discover'},
    {id:'suggested',label:'Suggested for You'},
    {id:'mytables',label:'My Tables'},
    {id:'waitlist',label:'Waitlist'+(myWaitlist.length?` · ${myWaitlist.length}`:'')},
    {id:'connections',label:'My Connections'},
  ];

  return(
    <main className="fb-page page-main">
      <div className="fb-hero">
        <div className="fb-hero-text">
          <span className="fb-hero-kicker"><Sparkles size={14}/> GOOD FOOD IS BETTER SHARED</span>
          <h1>Meet over a meal.<br/><em>Leave with a story.</em></h1>
          <p>Find your next campus table by cuisine, budget or vibe. Meet at a public restaurant and make dinner the best part of your day.</p>
          <div className="fb-hero-actions">
            <button className="btn-primary" onClick={()=>setModal('create')}><Plus size={16}/> Plan a meal</button>
            <button className="btn-light" onClick={()=>setTab('suggested')}><Star size={16}/> Find your people</button>
          </div>
          <div className="fb-hero-perks"><span><Shield size={14}/> Public places</span><i/><span><Users size={14}/> Your own pace</span><i/><span><Heart size={14}/> New connections</span></div>
        </div>
        <div className="fb-hero-visual">
          <img src={BIRYANI_IMAGE} alt="A shared meal ready to enjoy" onError={fallbackFoodImage}/>
          <div className="fb-hero-image-shade"/>
          <span className="fb-hero-image-label"><Flame size={13}/> CAMPUS TABLES, GOOD VIBES</span>
          <div className="fb-hero-float-card"><span><Users size={17}/></span><div><b>There's room at the table</b><small>Find a crew for your next meal</small></div></div>
          <span className="fb-hero-sticker"><Sparkles size={14}/> Meet your food people</span>
        </div>
        <div className="fb-hero-stats">
          <div><b>{open.length}</b><span>Open tables</span></div>
          <div><b>{open.reduce((n,s)=>n+s.people,0)}</b><span>Students dining</span></div>
          <div><b>{connections.length}</b><span>Your connections</span></div>
        </div>
      </div>

      <div className="fb-safety"><Icon as={Shield} size={15}/><span><b>Meet at public restaurants.</b> Accounts are demo accounts; campus or student status is not verified. You can leave any table at any time.</span></div>

      <div className="fb-tabs">{tabs.map(t=><button key={t.id} className={'fb-tab'+(tab===t.id?' active':'')} onClick={()=>setTab(t.id)}>{t.label}</button>)}</div>

      {tab==='discover'&&<>
        <div className="fb-discover-intro" id="fb-discover">
          <div><span className="section-kicker">GOOD TABLES, GOOD COMPANY</span><h2>Find your next food plan.</h2><p>Browse open tables around campus and join the one that feels right.</p></div>
          <div className="fb-open-count"><span><Users size={15}/></span><b>{open.filter(s=>s.people<s.capacity).length}</b><small>tables with seats</small></div>
        </div>
        <div className="fb-toolbar">
          <label className="fb-search"><Icon as={Search}/><input aria-label="Search tables, cuisine or interests" placeholder="Search tables, cuisine, interests…" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button type="button" aria-label="Clear search" onClick={()=>setQuery('')}><X size={15}/></button>}</label>
          <div className="fb-chips" aria-label="Filter by cuisine">{CUISINES.map(c=><button type="button" key={c} aria-pressed={cuisineFilter===c} className={'fb-chip'+(cuisineFilter===c?' active':'')} onClick={()=>setCuisineFilter(c)}>{c}</button>)}</div>
          <button type="button" className="btn-primary fb-create-btn" onClick={()=>setModal('create')}><Plus size={15}/> Create table</button>
        </div>
        <div className="fb-filter-bar">
          <div className="fb-date-filters" aria-label="Filter by date">{DATES.map(date=><button type="button" key={date} aria-pressed={dateFilter===date} className={dateFilter===date?'active':''} onClick={()=>setDateFilter(date)}>{date}</button>)}</div>
          <button type="button" className={'fb-seats-filter'+(openSeatsOnly?' active':'')} aria-pressed={openSeatsOnly} onClick={()=>setOpenSeatsOnly(value=>!value)}><Users size={14}/> Seats available</button>
          <label className="fb-sort">Sort by<select aria-label="Sort dining tables" value={sortBy} onChange={e=>setSortBy(e.target.value)}><option value="recommended">Best fit</option><option value="budget">Lowest budget</option><option value="seats">Most seats</option><option value="people">Most people</option></select></label>
        </div>
        {availableInterests.length>0&&<div className="fb-interest-discovery"><div><span className="section-kicker">FIND YOUR PEOPLE</span><p>Browse open tables by shared interests.</p></div><div className="fb-interest-chips"><button type="button" aria-pressed={!interestFilter} className={!interestFilter?'active':''} onClick={()=>setInterestFilter('')}>All interests</button>{availableInterests.map(interest=><button type="button" key={interest} aria-pressed={interestFilter===interest} className={interestFilter===interest?'active':''} onClick={()=>setInterestFilter(current=>current===interest?'':interest)}>{interest}</button>)}</div></div>}
        {loading?<div className="fb-loading" role="status"><span/><span/><span/>Finding good tables near you…</div>:loadError?<FBEmpty title="Couldn’t load tables" sub={loadError} action="Try again" onAction={()=>setReloadCount(count=>count+1)}/>:discover.length===0?<FBEmpty title="No tables found" sub="Try another cuisine, date or search—or create a table of your own." action="Clear filters" onAction={()=>{setQuery('');setCuisineFilter('All');setInterestFilter('');setDateFilter('All dates');setOpenSeatsOnly(false);setSortBy('recommended');}}/>:
        <div className="fb-grid">{discover.map(s=><TableCard key={s.id} session={s} joined={mySessions.includes(s.id)} waitlisted={myWaitlist.includes(s.id)} onJoin={()=>joinTable(s)} onLeave={()=>leaveTable(s)} busy={busy}/>)}</div>}
      </>}

      {tab==='suggested'&&<>
        <div className="fb-section-head"><span className="section-kicker">PICKED FOR YOU</span><h2>Tables that match your vibe.</h2><p>Based on shared interests, department and year. Update your profile to improve suggestions.</p></div>
        {loading?<div className="fb-loading" role="status">Finding tables that fit your vibe…</div>:loadError?<FBEmpty title="Couldn’t load suggestions" sub={loadError} action="Try again" onAction={()=>setReloadCount(count=>count+1)}/>:suggested.length===0?<FBEmpty title="No suggestions yet" sub="Update your interests and department in your profile to get personalised table suggestions."/>:
        <div className="fb-grid">{suggested.map(s=><TableCard key={s.id} session={s} joined={mySessions.includes(s.id)} waitlisted={myWaitlist.includes(s.id)} onJoin={()=>joinTable(s)} onLeave={()=>leaveTable(s)} busy={busy} suggested/>)}</div>}
        <div className="fb-suggest-note"><Icon as={UserCheck} size={14}/> Suggestions are based on shared interests and department. <button className="fb-link" onClick={()=>notify('Go to Profile to update your interests and department.')}>Update your profile →</button></div>
      </>}

      {tab==='mytables'&&<>
        <div className="fb-section-head"><span className="section-kicker">YOUR TABLES</span><h2>Tables you host or joined.</h2></div>
        {loading?<div className="fb-loading" role="status">Loading your tables…</div>:loadError?<FBEmpty title="Couldn’t load your tables" sub={loadError} action="Try again" onAction={()=>setReloadCount(count=>count+1)}/>:myTables.length===0?<FBEmpty title="No tables yet" sub="Join an open table or create your own." action="Discover tables" onAction={()=>setTab('discover')}/>:
        <div className="fb-grid">{myTables.map(s=><TableCard key={s.id} session={s} joined waitlisted={false} onJoin={()=>joinTable(s)} onLeave={()=>leaveTable(s)} onClose={s.viewerHost?()=>closeTable(s):null} onCancel={s.viewerHost?()=>cancelTable(s):null} onEatAgain={s.status==='closed'||s.status==='cancelled'?()=>eatAgain(s):null} busy={busy} mine/>)}</div>}
      </>}

      {tab==='waitlist'&&<>
        <div className="fb-section-head"><span className="section-kicker">WAITLIST</span><h2>Tables you're waiting for.</h2><p>You'll get a seat if someone leaves before the session.</p></div>
        {loading?<div className="fb-loading" role="status">Checking your waitlist…</div>:loadError?<FBEmpty title="Couldn’t load your waitlist" sub={loadError} action="Try again" onAction={()=>setReloadCount(count=>count+1)}/>:waitlistTables.length===0?<FBEmpty title="Not on any waitlist" sub="Join a full table to get on the waitlist automatically."/>:
        <div className="fb-grid">{waitlistTables.map(s=><TableCard key={s.id} session={s} joined={false} waitlisted onJoin={()=>joinTable(s)} onLeave={()=>leaveTable(s)} busy={busy}/>)}</div>}
      </>}

      {tab==='connections'&&<>
        <div className="fb-section-head"><span className="section-kicker">MY CONNECTIONS</span><h2>Students you've dined with.</h2><p>Save connections after a session and arrange another meal together.</p></div>
        {loading?<div className="fb-loading" role="status">Loading your connections…</div>:loadError?<FBEmpty title="Couldn’t load connections" sub={loadError} action="Try again" onAction={()=>setReloadCount(count=>count+1)}/>:connections.length===0?<FBEmpty title="No connections yet" sub="After dining together, click 'Eat Again?' on a past table to save your connections."/>:
        <div className="fb-connections">
          {connections.map(name=><div key={name} className="fb-connection-card"><i>{name[0]}</i><div><b>{name}</b><small>CampusBite account · not verified</small></div><button className="btn-primary fb-eatagain-btn" onClick={()=>{setConnectionToInvite(name);setModal('create');notify(`Table title prefilled for ${name}. Share the invite link yourself after creating it.`)}}><Utensils size={13}/> Eat again</button></div>)}
        </div>}
        {connections.length>0&&<div className="fb-eatagain-banner"><div><b>🍽️ Ready for another meal?</b><p>Create a new table and invite your saved connections.</p></div><button className="btn-primary" onClick={()=>setModal('create')}><Plus size={15}/> Start a new table</button></div>}
      </>}

      {msg&&<div className="fb-alert">{msg}<button onClick={()=>setMsg('')}><X size={14}/></button></div>}

      {modal==='create'&&<FBModal onClose={()=>setModal('')}><CreateTableForm onCreate={createTable} busy={busy} token={token} initialTitle={connectionToInvite?`Dinner again with ${connectionToInvite}`:''} onClose={()=>setModal('')}/></FBModal>}
    </main>
  );
}

function TableCard({session:s,joined,waitlisted,onJoin,onLeave,onClose,onCancel,onEatAgain,busy,mine,suggested}){
  const full=s.people>=s.capacity;
  const isHost=s.viewerHost;
  const cancelled=s.status==='cancelled';
  const closed=s.status==='closed';
  const availSeats=s.capacity-s.people;
  const restaurantCuisine=(s.restaurantDetails?.cuisines||[]).join(', ')||s.cuisine;

  return(
    <article className={'fb-card'+(cancelled?' fb-card-cancelled':'')+(suggested?' fb-card-suggested':'')}>
      {suggested&&<div className="fb-suggested-badge"><Star size={11}/> Suggested for you</div>}
      {cancelled&&<div className="fb-status-badge cancelled">Cancelled</div>}
      {closed&&!cancelled&&<div className="fb-status-badge closed">Closed</div>}
      <div className="fb-card-photo">
        <img src={tableImage(s)} alt={`${s.cuisine||'Campus'} food near ${s.restaurant}`} loading="lazy" onError={fallbackFoodImage}/>
        <div className="fb-card-photo-shade"/>
        <span className="fb-photo-cuisine"><Utensils size={12}/>{restaurantCuisine||'Any cuisine'}</span>
        <span className="fb-photo-seats"><Users size={12}/>{s.people} going</span>
        <span className="fb-photo-emoji">{s.emoji||'🍽️'}</span>
      </div>
      <div className="fb-card-top">
        <span className="fb-card-label">{closed||cancelled?'TABLE '+s.status.toUpperCase():full?'FILLING UP':'CAMPUS TABLE'}</span>
        <span className={'fb-seats'+(full?' full':availSeats<=1?' almost':'')}>{full?'FULL':availSeats===1?'1 seat left':`${availSeats} seats left`}</span>
      </div>
      <h3 className="fb-card-title">{s.title}</h3>
      {isHost&&<span className="fb-host-badge">You're hosting</span>}
      {s.providerType==='swiggy'&&<div className="fb-swiggy-source">
        <b>{s.restaurantSourceMode==='mock'?'Illustrative mock Swiggy listing':'Swiggy Food restaurant listing'}</b>
        {s.restaurantDetails?.areaName&&<span> · {s.restaurantDetails.areaName}</span>}
        {s.restaurantDetails?.avgRating!==undefined&&<span> · ★ {s.restaurantDetails.avgRating}</span>}
        {s.restaurantDetails?.costForTwo&&<span> · {s.restaurantDetails.costForTwo}</span>}
        {s.restaurantDetails?.availabilityStatus&&<span> · Swiggy delivery status: {s.restaurantDetails.availabilityStatus}</span>}
        <div>Delivery status does not confirm dine-in availability or a reservation.</div>
      </div>}
      <div className="fb-card-meta">
        <span><Icon as={MapPin} size={13}/>{s.restaurant}</span>
        <span><Icon as={CalendarDays} size={13}/>{s.date||s.time}</span>
        <span><Icon as={Utensils} size={13}/>{restaurantCuisine}</span>
        <span><Icon as={Users} size={13}/>{s.people} / {s.capacity} students</span>
      </div>
      <div className="fb-card-tags">
        <span className="fb-tag">₹{s.budget}/person</span>
        {s.tag&&<span className="fb-tag">{s.tag}</span>}
        {(s.interests||[]).slice(0,2).map(i=><span key={i} className="fb-tag interest">{i}</span>)}
      </div>
      {s.department&&<div className="fb-dept"><Icon as={BookOpen} size={12}/>{s.department}</div>}
      <div className="fb-card-members">
        {s.members.slice(0,4).map((m,i)=><i key={m} style={{zIndex:5-i}}>{m[0]}</i>)}
        {s.people>4&&<i>+{s.people-4}</i>}
        <span className="fb-member-names">{s.members.slice(0,2).join(', ')}{s.people>2?` +${s.people-2} more`:''}</span>
      </div>
      {(s.waitlist||[]).length>0&&<div className="fb-waitlist-note"><Clock size={11}/> {s.waitlist.length} on waitlist</div>}
      <div className="fb-card-actions">
        {!cancelled&&!closed&&!joined&&!waitlisted&&<button className={'fb-join-btn'+(full?' fb-waitlist-btn':'')} disabled={busy} onClick={onJoin}>{full?'Join Waitlist':'Join Table'}</button>}
        {!cancelled&&waitlisted&&<button className="fb-leave-btn" disabled={busy} onClick={onLeave}>Leave Waitlist</button>}
        {!cancelled&&joined&&!isHost&&<button className="fb-leave-btn" disabled={busy} onClick={onLeave}>Leave Table</button>}
        {mine&&isHost&&!cancelled&&s.status==='open'&&<><button className="fb-close-btn" disabled={busy} onClick={onClose}>Close Table</button><button className="fb-cancel-btn" disabled={busy} onClick={onCancel}>Cancel</button></>}
        {onEatAgain&&<button className="fb-eatagain-btn-card" onClick={onEatAgain}><Heart size={13}/> Eat Again?</button>}
      </div>
    </article>
  );
}

function FBEmpty({title,sub,action,onAction}){
  return(
    <div className="fb-empty">
      <span>🍽️</span>
      <h3>{title}</h3>
      <p>{sub}</p>
      {action&&<button className="fb-link" onClick={onAction}>{action} <ArrowRight size={14}/></button>}
    </div>
  );
}

function FBModal({children,onClose}){
  return(
    <div className="fb-modal-backdrop" onMouseDown={e=>e.target===e.currentTarget&&onClose()}>
      <div className="fb-modal">
        <button className="fb-modal-close" onClick={onClose}><X size={18}/></button>
        {children}
      </div>
    </div>
  );
}

function CreateTableForm({onCreate,busy,token,initialTitle}){
  const [form,setForm]=useState({title:initialTitle||'',restaurant:'',providerType:'manual',swiggyRestaurantId:'',cuisine:'North Indian',budget:150,date:'Today · 7:30 PM',capacity:5,tag:'Come say hello',department:'',interests:[]});
  const [step,setStep]=useState(1);
  const [restaurantSource,setRestaurantSource]=useState('manual');
  const [manualRestaurant,setManualRestaurant]=useState('');
  const [restaurantQuery,setRestaurantQuery]=useState('');
  const [restaurantResults,setRestaurantResults]=useState([]);
  const [selectedRestaurant,setSelectedRestaurant]=useState(null);
  const [restaurantMode,setRestaurantMode]=useState('');
  const [restaurantSearchError,setRestaurantSearchError]=useState('');
  const [searchingRestaurants,setSearchingRestaurants]=useState(false);
  const set=k=>v=>setForm(f=>({...f,[k]:v}));
  const toggleInterest=i=>setForm(f=>({...f,interests:f.interests.includes(i)?f.interests.filter(x=>x!==i):[...f.interests,i]}));
  const changeRestaurantSource=source=>{
    if(source==='swiggy'&&restaurantSource==='manual')setManualRestaurant(form.restaurant);
    setRestaurantSource(source);
    setRestaurantSearchError('');
    setSelectedRestaurant(null);
    if(source==='manual')setForm(f=>({...f,restaurant:manualRestaurant,providerType:'manual',swiggyRestaurantId:''}));
    else setForm(f=>({...f,restaurant:'',providerType:'swiggy',swiggyRestaurantId:''}));
  };
  const searchRestaurants=async event=>{
    event?.preventDefault();
    const query=restaurantQuery.trim();
    if(!query)return;
    setSearchingRestaurants(true);
    setRestaurantSearchError('');
    try{
      const response=await fetch(`${API}/restaurants?q=${encodeURIComponent(query)}`,{headers:{Authorization:`Bearer ${token}`}});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||'Restaurant search is unavailable.');
      setRestaurantResults(Array.isArray(data)?data:[]);
      setRestaurantMode(response.headers.get('x-campusbite-food-mode')||'unknown');
    }catch(error){
      setRestaurantResults([]);
      setRestaurantSearchError(error.message||'Restaurant search is unavailable.');
    }finally{setSearchingRestaurants(false);}
  };
  const selectRestaurant=restaurant=>{
    setSelectedRestaurant(restaurant);
    setForm(f=>({...f,restaurant:restaurant.name,providerType:'swiggy',swiggyRestaurantId:restaurant.id}));
  };
  const detailsValid=form.title.trim().length>=3&&form.title.trim().length<=100&&
    (restaurantSource==='swiggy'
      ? selectedRestaurant?.availabilityStatus==='OPEN'&&typeof selectedRestaurant.id==='string'
      : form.restaurant.trim().length>=3&&form.restaurant.trim().length<=150)&&
    Number.isFinite(Number(form.budget))&&Number(form.budget)>=1&&Number(form.budget)<=100000;

  return(
    <div className="fb-create-form">
      <span className="section-kicker">CREATE A TABLE · STEP {step} OF 2</span>
      <h2>{step===1?'Set up your table':'Add your details'}</h2>
      {step===1&&<>
        <label>Table title<input required minLength="3" maxLength="100" placeholder="e.g. First-year food buddies" value={form.title} onChange={e=>set('title')(e.target.value)}/></label>
        <div className="fb-restaurant-source-toggle" role="group" aria-label="Choose restaurant source">
          <button type="button" aria-pressed={restaurantSource==='manual'} className={restaurantSource==='manual'?'active':''} onClick={()=>changeRestaurantSource('manual')}>Enter manually</button>
          <button type="button" aria-pressed={restaurantSource==='swiggy'} className={restaurantSource==='swiggy'?'active':''} onClick={()=>changeRestaurantSource('swiggy')}>Search Swiggy restaurants</button>
        </div>
        {restaurantSource==='manual'
          ? <label>Public restaurant<input required minLength="3" maxLength="150" placeholder="e.g. Café Mocha, University Road" value={form.restaurant} onChange={e=>{setManualRestaurant(e.target.value);setForm(f=>({...f,restaurant:e.target.value,providerType:'manual',swiggyRestaurantId:''}));}}/></label>
          : <div className="fb-swiggy-restaurant-picker">
              <p>Search Swiggy Food restaurant listings. They describe delivery discovery, not confirmed dine-in availability or a reservation.</p>
              <form className="fb-swiggy-search" onSubmit={searchRestaurants}>
                <input aria-label="Search Swiggy restaurants" placeholder="Search restaurant or cuisine" value={restaurantQuery} onChange={e=>setRestaurantQuery(e.target.value)}/>
                <button type="submit" className="btn-primary" disabled={searchingRestaurants||!restaurantQuery.trim()}>{searchingRestaurants?'Searching…':<><Search size={14}/> Search</>}</button>
              </form>
              {restaurantMode==='mock'&&<div className="fb-swiggy-mock-note">Illustrative mock Swiggy data — these are not live restaurant listings.</div>}
              {restaurantSearchError&&<div className="fb-swiggy-search-error" role="alert">{restaurantSearchError}</div>}
              {restaurantResults.length>0&&<div className="fb-swiggy-results" aria-label="Swiggy restaurant search results">
                {restaurantResults.map(restaurant=>{
                  const available=restaurant.availabilityStatus==='OPEN'&&typeof restaurant.id==='string';
                  return <button type="button" key={restaurant.id||restaurant.name} className={'fb-swiggy-result'+(selectedRestaurant?.id===restaurant.id?' selected':'')} onClick={()=>selectRestaurant(restaurant)} disabled={!available}>
                    {restaurant.imageUrl&&<img src={restaurant.imageUrl} alt="" onError={fallbackFoodImage}/>}
                    <span className="fb-swiggy-result-info"><b>{restaurant.name}</b><small>{(restaurant.cuisines||[]).join(', ')||'Cuisine not provided'}{restaurant.areaName?` · ${restaurant.areaName}`:''}</small><small>{restaurant.avgRating!==undefined?`★ ${restaurant.avgRating}${restaurant.totalRatings?` (${restaurant.totalRatings})`:''} · `:''}{restaurant.costForTwo||''}{restaurant.distanceKm!==undefined?` · ${restaurant.distanceKm} km`:''}</small><small>Swiggy delivery listing: {restaurant.availabilityStatus||'Status unavailable'}{restaurant.deliveryTimeRange?` · ${restaurant.deliveryTimeRange}`:''}{restaurant.offer?` · ${restaurant.offer}`:''}</small></span>
                    {!available&&<span className="fb-swiggy-closed">Not selectable</span>}
                  </button>;
                })}
              </div>}
              {selectedRestaurant&&<div className="fb-swiggy-selected" aria-live="polite">
                <b>Selected: {selectedRestaurant.name}</b>
                <span>{(selectedRestaurant.cuisines||[]).join(', ')}{selectedRestaurant.areaName?` · ${selectedRestaurant.areaName}`:''}</span>
                {restaurantMode==='mock'&&<small>Illustrative mock listing. No live Swiggy service was contacted.</small>}
                <small>OPEN refers to Swiggy delivery listing status only; it does not confirm dine-in availability or reserve a table.</small>
                <button type="button" className="fb-link" onClick={()=>{setSelectedRestaurant(null);setForm(f=>({...f,restaurant:'',swiggyRestaurantId:''}));}}>Choose another restaurant</button>
              </div>}
            </div>}
        <div className="fb-form-row">
          <label>Cuisine<select value={form.cuisine} onChange={e=>set('cuisine')(e.target.value)}>{CUISINES.filter(c=>c!=='All').map(c=><option key={c}>{c}</option>)}</select></label>
          <label>Budget per person (₹)<input type="number" min="1" max="100000" required value={form.budget} onChange={e=>set('budget')(e.target.value)}/></label>
        </div>
        <div className="fb-form-row">
          <label>Date & time<select value={form.date} onChange={e=>set('date')(e.target.value)}><option>Today · 7:30 PM</option><option>Today · 8:00 PM</option><option>Today · 8:30 PM</option><option>Tomorrow · 7:00 PM</option><option>Tomorrow · 8:00 PM</option></select></label>
          <label>Seats<select value={form.capacity} onChange={e=>set('capacity')(Number(e.target.value))}><option value={3}>3 students</option><option value={4}>4 students</option><option value={5}>5 students</option><option value={6}>6 students</option></select></label>
        </div>
        <div className="fb-form-actions">
          <button type="button" className="btn-primary" disabled={!detailsValid} onClick={()=>setStep(2)}>Next <ArrowRight size={15}/></button>
        </div>
      </>}
      {step===2&&<>
        <label>Your department<select value={form.department} onChange={e=>set('department')(e.target.value)}><option value="">Select department</option>{DEPTS.map(d=><option key={d}>{d}</option>)}</select></label>
        <label>A short tag line<input placeholder="e.g. Easygoing dinner" value={form.tag} onChange={e=>set('tag')(e.target.value)}/></label>
        <div className="fb-interests-label">Your interests <small>(helps suggest your table to the right people)</small></div>
        <div className="fb-interests">{INTERESTS.map(i=><button type="button" key={i} className={'fb-interest'+(form.interests.includes(i)?' selected':'')} onClick={()=>toggleInterest(i)}>{i}</button>)}</div>
      <div className="fb-verify-note"><Check size={14}/> Demo account · Public venue · Anyone can leave anytime</div>
        <div className="fb-form-actions">
          <button type="button" className="fb-back-btn" onClick={()=>setStep(1)}>← Back</button>
          <button type="button" className="btn-primary" disabled={busy} onClick={()=>onCreate(form)}>{busy?'Creating…':'Open table'} <ArrowRight size={15}/></button>
        </div>
      </>}
    </div>
  );
}
