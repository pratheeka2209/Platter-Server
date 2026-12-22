import React,{useEffect,useMemo,useState}from'react';
import{Utensils,Users,Search,MapPin,Clock,ArrowRight,Plus,Minus,Check,Heart,Leaf,ChevronRight,ChevronDown,Menu,X,Bell,Flame,Star,CalendarDays,Sparkles,Home as HomeIcon,ClipboardList,UserRound}from'lucide-react';
import BatchBite from'./BatchBite.jsx';
import FoodBuddy from'./FoodBuddy.jsx';
import SmartMealMatching from'./SmartMealMatching.jsx';
import RestaurantBrowser from'./RestaurantBrowser.jsx';
import IndiaRestrosOrderReview from './IndiaRestrosOrderReview.jsx';
import {API_BASE} from'./api.js';
import {BIRYANI_IMAGE,fallbackFoodImage,imageForOffer} from'./food-images.js';
import RestaurantSurplusDashboard from './RestaurantSurplusDashboard.jsx';

const icon=(I,size=18)=><I size={size} strokeWidth={1.8}/>;
const API=API_BASE;

const pics={
  biryani:BIRYANI_IMAGE,
};

const CATEGORIES=[
  {label:'Biryani',img:BIRYANI_IMAGE},
  {label:'Pizza',img:'https://images.unsplash.com/photo-1513104890138-7c749659a591?w=120&q=80'},
  {label:'Thali',img:'https://images.unsplash.com/photo-1546833999-b9f581a1996d?w=120&q=80'},
  {label:'Dosa',img:'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?w=120&q=80'},
];

export default function App(){
  if(window.location.pathname === '/restaurant') return <RestaurantSurplusDashboard/>;
  return <StudentApp/>;
}

function StudentApp(){
  const[page,setPage]=useState(()=>localStorage.getItem('campusbite-session')&&(new URLSearchParams(location.search).has('group')||new URLSearchParams(location.search).has('batchbiteGroup'))?'BatchBite':'Home');
  const[authToken,setAuthToken]=useState(()=>localStorage.getItem('campusbite-session')||'');
  const[authLoading,setAuthLoading]=useState(true);
  const[authMode,setAuthMode]=useState(()=>!localStorage.getItem('campusbite-session')&&new URLSearchParams(location.search).has('batchbiteGroup')?'login':'');
  const[pendingPage,setPendingPage]=useState(()=>new URLSearchParams(location.search).has('batchbiteGroup')?'BatchBite':'');
  const[offers,setOffers]=useState([]);
  const[sessions,setSessions]=useState([]);
  const[favorites,setFavorites]=useState([]);
  const[swiggyFavorites,setSwiggyFavorites]=useState([]);
  const[recommendations,setRecommendations]=useState([]);
  const[launchOffer,setLaunchOffer]=useState('');
  const[launchOfferMode,setLaunchOfferMode]=useState('create');
  const[restaurantContext,setRestaurantContext]=useState(null);
  const[restaurantOrderDraft,setRestaurantOrderDraft]=useState(()=>{try{const saved=JSON.parse(localStorage.getItem('campusbite-indiarestros-order-draft')||'null');return saved?.restaurant&&Array.isArray(saved.items)?saved:null;}catch{return null;}});
  const[query,setQuery]=useState('');
  const[toast,setToast]=useState('');
  const[modal,setModal]=useState('');
  const[sessionSubmitting,setSessionSubmitting]=useState(false);
  const[profileSaving,setProfileSaving]=useState(false);
  const[homeFilter,setHomeFilter]=useState('all');
  const[profile,setProfile]=useState({name:'',email:'',college:'',year:'1st year',preference:'Any',budget:150,department:'',interests:[]});
  const[mySessions,setMySessions]=useState([]);
  const[restaurantLocation,setRestaurantLocation]=useState(()=>{try{return JSON.parse(localStorage.getItem('campusbite-restaurant-location'))||{lat:13.0100,lon:80.2350,label:'Anna University, Chennai'};}catch{return {lat:13.0100,lon:80.2350,label:'Anna University, Chennai'};}});
  const[locationOpen,setLocationOpen]=useState(false),[locationQuery,setLocationQuery]=useState(''),[locationResults,setLocationResults]=useState([]),[locationBusy,setLocationBusy]=useState(false),[locationError,setLocationError]=useState('');

  useEffect(()=>{
    if(!authToken){setAuthLoading(false);setSwiggyFavorites([]);return;}
    const headers={Authorization:`Bearer ${authToken}`};
    Promise.all([fetch(API+'/offers',{headers}),fetch(API+'/sessions',{headers}),fetch(API+'/students/profile',{headers}),fetch(API+'/favorites',{headers}),fetch(API+'/favorites/swiggy',{headers}),fetch(API+'/recommendations',{headers})])
      .then(async([offerRes,sessionRes,profileRes,favoriteRes,swiggyFavoriteRes,recommendationRes])=>{
        const responses=[offerRes,sessionRes,profileRes,favoriteRes,swiggyFavoriteRes,recommendationRes];
        if(responses.some(response=>response.status===401))throw new Error('session');
        if(responses.some(response=>!response.ok))throw new Error('Could not load your account data. Refresh to try again.');
        const [offersData,sessionsData,profileData,favoriteData,swiggyFavoriteData,recommendationData]=await Promise.all(responses.map(response=>response.json()));
        setProfile(profileData);setOffers(offersData);setSessions(sessionsData);setFavorites(favoriteData);setSwiggyFavorites(swiggyFavoriteData);setRecommendations(recommendationData);setMySessions(sessionsData.filter(s=>s.viewerMember||s.viewerHost).map(s=>s.id));
      }).catch(error=>{if(error.message==='session'){localStorage.removeItem('campusbite-session');setAuthToken('');setSwiggyFavorites([]);}else notify(error.message);}).finally(()=>setAuthLoading(false));
  },[authToken]);

  const notify=t=>{setToast(t);setTimeout(()=>setToast(''),2800)};
  useEffect(()=>{try{if(restaurantOrderDraft)localStorage.setItem('campusbite-indiarestros-order-draft',JSON.stringify(restaurantOrderDraft));else localStorage.removeItem('campusbite-indiarestros-order-draft');}catch{notify('Could not save your IndiaRestros cart in this browser. Keep this page open while reviewing it.');}},[restaurantOrderDraft]);
  function chooseRestaurantLocation(next){setRestaurantLocation(next);localStorage.setItem('campusbite-restaurant-location',JSON.stringify(next));setLocationOpen(false);setLocationResults([]);setLocationError('');}
  async function searchRestaurantLocations(event){
    event.preventDefault();if(!locationQuery.trim())return;setLocationBusy(true);setLocationError('');
    try{const response=await fetch(`${API}/indiarestros/places?q=${encodeURIComponent(locationQuery.trim())}&type=locality&limit=8`,{headers:{Authorization:`Bearer ${authToken}`}});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Could not search for that location.');const rows=Array.isArray(data)?data:['places','results','hits','items','data'].map(key=>data?.[key]).find(Array.isArray)||[];setLocationResults(rows);if(!rows.length)setLocationError('No matching places found. Try a nearby area or city.');}catch(error){setLocationError(error.message);}finally{setLocationBusy(false);}
  }
  async function selectRestaurantPlace(place){
    let item=place;if((place.lat==null&&place.latitude==null||place.lon==null&&place.longitude==null)&&place.id){try{const response=await fetch(`${API}/indiarestros/places/${encodeURIComponent(place.id)}`,{headers:{Authorization:`Bearer ${authToken}`}});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Could not load this place.');item=data.place||data.data||data;}catch(error){setLocationError(error.message);return;}}
    const lat=Number(item.lat??item.latitude),lon=Number(item.lon??item.longitude);chooseRestaurantLocation({...Number.isFinite(lat)&&Number.isFinite(lon)?{lat,lon}:{},label:item.name||item.locality||item.city||'Selected location',near:item.name||item.locality||item.city,city:item.city_slug||item.city,locality:item.locality_slug||item.locality});
  }
  function useRestaurantCurrentLocation(){if(!navigator.geolocation){setLocationError('Location access is not supported by this browser.');return;}setLocationBusy(true);setLocationError('');navigator.geolocation.getCurrentPosition(position=>{chooseRestaurantLocation({lat:position.coords.latitude,lon:position.coords.longitude,label:'Current location'});setLocationBusy(false);},()=>{setLocationBusy(false);setLocationError('Could not read your location. Allow location access or search for a place.');},{enableHighAccuracy:false,timeout:8000,maximumAge:300000});}
  const go=p=>{
    if(!authToken&&p!=='Home'){
      setPendingPage(p);
      setAuthMode('login');
      window.scrollTo(0,0);
      return;
    }
    setPage(p);
    setAuthMode('');
    window.scrollTo(0,0);
  };
  function reviewIndiaRestroOrder(order){setRestaurantOrderDraft({...order,location:restaurantLocation});go('Review Order');}
  function clearIndiaRestroOrder(){setRestaurantOrderDraft(null);}
  function continueIndiaRestroGroupOrder(){setRestaurantContext(null);go('BatchBite');}
  function markIndiaRestroOrderTransferred(){setRestaurantOrderDraft(null);}
  const openIndiaRestro=(item,mode)=>{
    if(mode==='restaurant'){setRestaurantContext(item);go('BatchBite');return;}
    if(!item){go('BatchBite');return;}
    setLaunchOffer(item.id);setLaunchOfferMode(mode||'individual');go('BatchBite');
  };

  const filtered=useMemo(()=>offers.filter(o=>(o.name+' '+o.restaurant+' '+(o.category||'')).toLowerCase().includes(query.toLowerCase())),[offers,query]);
  const homeOffers=useMemo(()=>filtered.filter(o=>{
    if(homeFilter==='veg')return o.category?.toLowerCase()==='veg';
    if(homeFilter==='budget')return Number(o.tiers?.[0]?.price??o.individualPrice)<=100;
    if(homeFilter==='saved')return favorites.includes(o.id);
    return true;
  }),[filtered,homeFilter,favorites]);
  const shownSessions=useMemo(()=>sessions.filter(s=>(s.title+' '+s.restaurant+' '+s.cuisine).toLowerCase().includes(query.toLowerCase())),[sessions,query]);
  useEffect(()=>{
    if(page!=='Home'||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const targets=document.querySelectorAll('[data-reveal]');
    if(!('IntersectionObserver' in window)){targets.forEach(target=>target.classList.add('is-visible'));return;}
    const observer=new IntersectionObserver(entries=>{
      entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add('is-visible');observer.unobserve(entry.target);}});
    },{threshold:.12});
    targets.forEach(target=>observer.observe(target));
    return()=>observer.disconnect();
  },[page,offers,sessions,favorites,swiggyFavorites,homeFilter,query]);

  async function apiRequest(path,options={}){
    const res=await fetch(API+path,{...options,headers:{Authorization:`Bearer ${authToken}`,...(options.body?{'Content-Type':'application/json'}:{}),...(options.headers||{})}});
    const body=await res.json().catch(()=>({}));if(!res.ok)throw new Error(body.error||'Request failed. Please try again.');return body;
  }

  async function reloadSessions(){const data=await apiRequest('/sessions');setSessions(data);setMySessions(data.filter(s=>s.viewerMember||s.viewerHost).map(s=>s.id));}
  async function createSession(data){
    setSessionSubmitting(true);
    try{await apiRequest('/sessions',{method:'POST',body:JSON.stringify(data)});await reloadSessions();setModal('');notify('Your table is open. Invite your campus!');}
    catch(error){notify(error.message);}finally{setSessionSubmitting(false);}
  }

  async function joinSession(s){
    try{const data=await apiRequest(`/sessions/${s.id}/join`,{method:'POST',body:JSON.stringify({})});await reloadSessions();notify(data.waitlisted?'You joined the waitlist.':"You're in! See you at the table.");}
    catch(error){notify(error.message);}
  }

  async function leaveSession(s){
    try{await apiRequest(`/sessions/${s.id}/leave`,{method:'POST',body:JSON.stringify({})});await reloadSessions();notify('You left the session.');}
    catch(error){notify(error.message);}
  }

  async function toggleFavorite(offer){
    const saved=favorites.includes(offer.id);
    try{await apiRequest(`/favorites/${offer.id}`,{method:saved?'DELETE':'POST'});setFavorites(items=>saved?items.filter(id=>id!==offer.id):[...new Set([...items,offer.id])]);notify(saved?'Meal removed from saved items.':'Meal saved.');}
    catch(error){notify(error.message);}
  }

  async function toggleSwiggyFavorite(favorite){
    try{
      if(favorite.id){
        await apiRequest(`/favorites/swiggy/${encodeURIComponent(favorite.id)}`,{method:'DELETE'});
        setSwiggyFavorites(items=>items.filter(item=>item.id!==favorite.id));
        notify('Swiggy favorite removed.');
      }else{
        const saved=await apiRequest('/favorites/swiggy',{method:'POST',body:JSON.stringify(favorite)});
        setSwiggyFavorites(items=>[saved,...items.filter(item=>item.id!==saved.id)]);
        notify('Swiggy favorite saved.');
      }
    }catch(error){notify(error.message);}
  }

  async function saveProfile(){setProfileSaving(true);try{const saved=await apiRequest('/students/profile',{method:'PUT',body:JSON.stringify(profile)});setProfile(saved);const next=await apiRequest('/recommendations');setRecommendations(next);notify('Preferences saved.');}catch(error){notify(error.message);}finally{setProfileSaving(false);}}

  if(authLoading&&authToken)return <main className="page-main"><p>Loading your CampusBite account…</p></main>;
  if(authMode&&!authToken)return <AuthScreen key={authMode} initialMode={authMode} onBack={()=>{setAuthMode('');setPendingPage('');}} onAuth={result=>{localStorage.setItem('campusbite-session',result.token);setProfile(result.student);setPage(pendingPage||'Home');setPendingPage('');setAuthMode('');setAuthToken(result.token);setAuthLoading(true);}}/>;

  return(
    <>
      {/* ── SWIGGY-STYLE TOPBAR ── */}
      <header className="topbar">
        <div className="nav-wrap">
          <button className="brand" onClick={()=>go('Home')}>
            <span className="brand-mark"><Utensils size={20}/></span>
            <span>Campus<span className="orange">Bite</span><small>Eat Together. Save Together. Connect Together.</small></span>
          </button>

          {authToken?<>
            <button className="location-btn" aria-label="Choose restaurant location" title="Choose restaurant location" onClick={()=>{setLocationOpen(true);setLocationError('');}}>
              <MapPin size={16} color="#fc8019"/>
              <span className="location-summary"><small>Choose location</small><b>{restaurantLocation.label}</b></span>
              <ChevronDown size={14} color="#686b78"/>
            </button>

            <div className="nav-search">
              <Search size={15}/>
              <input placeholder="Search for restaurants and food" value={query} onChange={e=>setQuery(e.target.value)}/>
            </div>

            <nav>
              {['Home','BatchBite',...(restaurantOrderDraft?.items?.length?['Review Order']:[]),'Smart Meals','Food Buddy','My Orders','My Groups'].map(n=>(
                <button className={page===n?'nav-active':''} onClick={()=>go(n)} key={n}>{n}</button>
              ))}
            </nav>

            <div className="nav-right">
              <button className="icon-btn" aria-label="Notifications" title="Notifications are not available in this demo" onClick={()=>notify('Notifications are not available in this demo.')}>{icon(Bell)}</button>
              <button className="profile-pill" onClick={()=>go('Profile')}>
                <span className="avatar">{profile.name.split(' ').map(part=>part[0]).slice(0,2).join('').toUpperCase()}</span>
                <span>{profile.name.split(' ')[0]}</span>
              </button>
              <button className="mobile-menu" onClick={()=>setModal('menu')}>{icon(Menu)}</button>
            </div>
          </>:<div className="guest-nav-actions">
            <button className="guest-login" onClick={()=>setAuthMode('login')}>Log in</button>
            <button className="guest-register" onClick={()=>setAuthMode('register')}>Sign up</button>
          </div>}
        </div>
      </header>
      {locationOpen&&<div className="location-picker-backdrop" onMouseDown={event=>event.target===event.currentTarget&&setLocationOpen(false)}><section className="location-picker" role="dialog" aria-modal="true" aria-labelledby="location-picker-title"><button className="location-picker-close" aria-label="Close location picker" onClick={()=>setLocationOpen(false)}><X size={18}/></button><span className="section-kicker">RESTAURANT LOCATION</span><h2 id="location-picker-title">Choose a location</h2><p>Restaurants will be shown near the location you select.</p><form className="location-picker-search" onSubmit={searchRestaurantLocations}><MapPin size={16}/><input autoFocus aria-label="Type a city or area" placeholder="Type a city, area or landmark" value={locationQuery} onChange={event=>setLocationQuery(event.target.value)}/><button type="submit" disabled={locationBusy}>Search</button></form><button type="button" className="location-current-button" onClick={useRestaurantCurrentLocation} disabled={locationBusy}><MapPin size={16}/>{locationBusy?'Finding location…':'Use current location'}</button>{locationError&&<p className="location-picker-error" role="alert">{locationError}</p>}{locationResults.length>0&&<div className="location-picker-results">{locationResults.map((place,index)=><button type="button" key={place.id||index} onClick={()=>selectRestaurantPlace(place)}><MapPin size={15}/><span><b>{place.name||place.locality||place.city||'Place'}</b><small>{[place.locality,place.city].filter(Boolean).join(', ')}</small></span><ChevronDown size={14}/></button>)}</div>}</section></div>}

      {/* ── HOME PAGE ── */}
      {page==='Home'&&(
        <>
          {/* Hero */}
          <section className="hero editorial-hero">
            <div className="hero-bg"/>
            <div className="hero-layout">
              <div className="hero-left" data-reveal>
                <span className="eyebrow">Good Food. Great Company.</span>
                <h1>Eat Together.<br/>Save Together.<br/>Connect Together.</h1>
                <p>Discover surplus meals, save through group ordering, and connect with fellow students over shared dining.</p>
                <form className="hero-search" onSubmit={e=>{e.preventDefault();go('BatchBite');}}>
                  <Search size={18}/><input aria-label="Search meals and restaurants" placeholder="Search meals, cuisines or restaurants" value={query} onChange={e=>setQuery(e.target.value)}/><button type="submit">Find food <ArrowRight size={15}/></button>
                </form>
                <div className="hero-actions">
                  <button className="btn-primary" onClick={()=>go('BatchBite')}>Explore Food <ArrowRight size={16}/></button>
                  <button className="btn-light" onClick={()=>{if(offers[0])setLaunchOffer(offers[0].id);go('BatchBite')}}>Start a BatchBite <Users size={16}/></button>
                </div>
              </div>
              <div className="hero-right" data-reveal>
                <div className="hero-feature">
                  <img className="hero-main-image" src={imageForOffer(offers.find(o=>o.id==='biryani')||offers[0])} alt={offers.find(o=>o.id==='biryani')?.name||offers[0]?.name||'Biryani feast'} onError={fallbackFoodImage}/>
                  <img className="hero-secondary-image" src={offers[1]?imageForOffer(offers[1]):CATEGORIES[1].img} alt={offers[1]?.name||'Campus favourite pizza'} onError={fallbackFoodImage}/>
                </div>
              </div>
            </div>
          </section>

          <div className="notice"><span>✳</span> Prototype demo · Surplus meals and student accounts are simulated for demonstration.</div>

          <main className="home-main">
            {/* Category strip */}
            <div className="category-strip">
              {CATEGORIES.map(c=>(
                <button key={c.label} className="cat-item" data-reveal onClick={()=>{setQuery(c.label);go('BatchBite')}}>
                  <img src={c.img} alt={c.label} onError={fallbackFoodImage}/>
                  <span>{c.label}</span>
                </button>
              ))}
            </div>

            {/* Feature cards */}
            <section className="welcome-row" data-reveal>
              <div>
                <span className="section-kicker">YOUR CAMPUS, YOUR COMMUNITY</span>
                <h2>There's more to dinner<br/>than what's on the plate.</h2>
              </div>
              <p>Spend a little less, meet someone new, and make campus feel more like home.</p>
            </section>

            <div className="feature-grid">
              <article className="feature feature-orange" data-reveal>
                <div className="feature-visual food-visual">
                  <img src={imageForOffer(offers.find(o=>o.id==='biryani'))||pics.biryani} alt="Dum Biryani Feast" onError={fallbackFoodImage}/>
                  <span className="round-icon">{icon(Flame)}</span>
                </div>
                <div className="feature-copy">
                  <span className="section-kicker">A GROUP ORDER THAT ADDS UP</span>
                  <h3>BatchBite</h3>
                  <p>The bigger the dinner crew, the smaller your bill. Join a group order and unlock better prices on good food.</p>
                  <button className="text-link" onClick={()=>go('BatchBite')}>Find your next meal <ArrowRight size={15}/></button>
                </div>
              </article>
              <article className="feature feature-green" data-reveal>
                <div className="feature-visual buddy-visual">
                  <div className="bubble b1">🍜</div>
                  <div className="bubble b2">👋</div>
                  <div className="bubble b3">🍕</div>
                  <div className="buddy-caption"><span>MEALS MADE SOCIAL</span><b>Find a table that fits your plans</b></div>
                  <div className="round-icon">{icon(Users)}</div>
                </div>
                <div className="feature-copy">
                  <span className="section-kicker">A SEAT SAVED FOR YOU</span>
                  <h3>Food Buddy</h3>
                  <p>New campus? New city? There's a seat at the table for you. Meet your people over a meal.</p>
                  <button className="text-link" onClick={()=>go('Food Buddy')}>Meet your food people <ArrowRight size={15}/></button>
                </div>
              </article>
            </div>

            {!authToken&&<section className="guest-discovery" data-reveal>
              <div className="guest-discovery-heading"><span className="section-kicker">A LITTLE SOMETHING FOR EVERY CRAVING</span><h2>Find your next favourite.</h2><p>Discover delicious meals and shared tables, all in one campus community.</p></div>
              <div className="guest-discovery-grid">
                {CATEGORIES.slice(0,3).map((category,index)=><button type="button" className="guest-discovery-card" key={category.label} onClick={()=>setAuthMode('register')}>
                  <img src={category.img} alt="" onError={fallbackFoodImage}/>
                  <span className="guest-discovery-shade"/>
                  <span className="guest-discovery-copy"><small>{['GOOD FOOD, BETTER TOGETHER','A SEAT AT THE TABLE','MADE FOR YOUR CAMPUS'][index]}</small><b>{['BatchBite','Food Buddy','Campus favourites'][index]}</b></span>
                  <span className="guest-discovery-arrow"><ArrowRight size={17}/></span>
                </button>)}
              </div>
              <button type="button" className="guest-discovery-cta" onClick={()=>setAuthMode('register')}>Join CampusBite <ArrowRight size={15}/></button>
            </section>}

            {/* Meal cards */}
            {authToken&&<>
            <RestaurantBrowser api={API} token={authToken} location={restaurantLocation} onNavigate={openIndiaRestro} onReviewOrder={reviewIndiaRestroOrder} orderDraft={restaurantOrderDraft}/>
            <section className="section-block" data-reveal>
              <div className="section-heading">
                <div><span className="section-kicker">TONIGHT'S GOOD FINDS</span><h2>Good food, going for less.</h2></div>
                <button className="text-link" onClick={()=>go('BatchBite')}>See all meals <ArrowRight size={15}/></button>
              </div>
              <div className="home-deal-filters" role="group" aria-label="Filter meal deals">
                {[['all','All deals'],['veg','Veg picks'],['budget','Under ₹100'],['saved','Saved']].map(([value,label])=><button type="button" key={value} className={homeFilter===value?'active':''} aria-pressed={homeFilter===value} onClick={()=>setHomeFilter(value)}>{label}{value==='saved'&&favorites.length+swiggyFavorites.length>0&&<span>{favorites.length+swiggyFavorites.length}</span>}</button>)}
              </div>
              <div className="meal-grid">
                {homeOffers.slice(0,3).map(o=><MealCard key={o.id} offer={o} saved={favorites.includes(o.id)} onFavorite={()=>toggleFavorite(o)} onJoin={()=>{setLaunchOffer(o.id);setLaunchOfferMode('create');go('BatchBite')}} onOrder={()=>{setLaunchOffer(o.id);setLaunchOfferMode('individual');go('BatchBite')}}/>)}
                {homeFilter==='saved'&&swiggyFavorites.map(favorite=><SwiggySavedFavorite key={favorite.id} favorite={favorite} onRemove={()=>toggleSwiggyFavorite(favorite)}/>)}
                {homeOffers.length===0&&!(homeFilter==='saved'&&swiggyFavorites.length>0)&&<div className="home-empty"><span>{homeFilter==='saved'?'♡':'🍽️'}</span><b>{homeFilter==='saved'?'No saved meals yet':'No meals match this filter'}</b><small>{homeFilter==='saved'?'Tap a heart on a surplus meal, Swiggy restaurant or dish to save it here.':'Try another filter or browse all available meals.'}</small><button type="button" className="text-link" onClick={()=>{setHomeFilter('all');setQuery('');}}>Show all meals <ArrowRight size={14}/></button></div>}
              </div>
            </section>

            {/* Session cards */}
            <section className="section-block buddy-strip" data-reveal>
              <div className="section-heading">
                <div><span className="section-kicker">MAKE ROOM AT THE TABLE</span><h2>Good food. Good company.</h2></div>
                <button className="text-link" onClick={()=>go('Food Buddy')}>Explore Food Buddy <ArrowRight size={15}/></button>
              </div>
              <div className="session-grid">
                {shownSessions.slice(0,3).map(s=><SessionCard key={s.id} session={s} joined={mySessions.includes(s.id)} onJoin={()=>mySessions.includes(s.id)?leaveSession(s):joinSession(s)} leave={()=>leaveSession(s)}/>)}
                {shownSessions.length===0&&<p>No tables match your search right now.</p>}
              </div>
            </section>
            </>}

            {/* How it works */}
            <section className="how" data-reveal>
              <div>
                <span className="section-kicker">THAT'S THE WHOLE IDEA</span>
                <h2>Good things happen<br/>when we eat together.</h2>
                <p>CampusBite makes it easier to enjoy affordable meals and feel at home on campus.</p>
              </div>
              <div className="steps">
                <div><span>01</span><b>Find your bite</b><small>Browse tonight's surplus deals or find an open table.</small></div>
                <div><span>02</span><b>Bring people together</b><small>Start a group, invite friends, or meet someone new.</small></div>
                <div><span>03</span><b>Enjoy more, spend less</b><small>Unlock lower prices and share a table, together.</small></div>
              </div>
            </section>

            <section className="impact" data-reveal>
              <div><span className="section-kicker">A SEAT FOR EVERYONE</span><h2>Better for your budget.<br/>A little kinder to the planet.</h2></div>
              <div className="impact-stat"><b>₹</b><span>More affordable meals<br/>for student life</span></div>
              <div className="impact-stat"><b>↗</b><span>Good food gets eaten,<br/>not thrown away</span></div>
              <div className="impact-stat"><b>♡</b><span>New faces become<br/>familiar friends</span></div>
            </section>
          </main>
        </>
      )}

      {page==='Review Order'&&<IndiaRestrosOrderReview order={restaurantOrderDraft} onBack={()=>go('Home')} onOrderGroup={continueIndiaRestroGroupOrder} onClear={()=>{clearIndiaRestroOrder();go('Home');}}/>}
      {page==='Food Buddy'&&<FoodBuddy profile={profile} notify={notify} token={authToken}/>}
      {page==='Smart Meals'&&<SmartMealMatching api={API} token={authToken} profile={profile} swiggyFavorites={swiggyFavorites} onToggleSwiggyFavorite={toggleSwiggyFavorite}/>}

      {page==='Profile'&&(
        <main className="page-main profile-page">
          <PageTitle kicker="A LITTLE ABOUT YOU" title={`Hello, ${profile.name.split(' ')[0]}.`} sub="Your campus profile and preferences help make good recommendations."/>
          <div className="profile-card">
            <div className="profile-top"><span className="avatar big">AS</span><div><h3>{profile.name}</h3><p>{profile.email} · <span className="verified">Demo account</span></p></div></div>
            <label>Student name<input value={profile.name} onChange={e=>setProfile({...profile,name:e.target.value})}/></label>
            <label>College email<input value={profile.email} onChange={e=>setProfile({...profile,email:e.target.value})}/></label>
            <label>College<input value={profile.college} onChange={e=>setProfile({...profile,college:e.target.value})}/></label>
            <label>Year of study<select value={profile.year} onChange={e=>setProfile({...profile,year:e.target.value})}><option>1st year</option><option>2nd year</option><option>3rd year</option><option>4th year</option></select></label>
            <label>Food preference<select value={profile.preference} onChange={e=>setProfile({...profile,preference:e.target.value})}><option>Veg</option><option>Non-veg</option><option>Any</option></select></label>
            <label>Meal budget (₹)<input type="number" min="1" max="100000" value={profile.budget} onChange={e=>setProfile({...profile,budget:Number(e.target.value)})}/></label>
            <label>Department<input maxLength="80" value={profile.department||''} onChange={e=>setProfile({...profile,department:e.target.value})}/></label>
            <label>Interests (comma separated)<input maxLength="400" value={(profile.interests||[]).join(', ')} onChange={e=>setProfile({...profile,interests:e.target.value.split(',').map(x=>x.trim()).filter(Boolean).slice(0,20)})}/></label>
            <button className="btn-primary" disabled={profileSaving} onClick={saveProfile}>{profileSaving?'Saving…':'Save preferences'} <Check size={15}/></button>
            <button className="btn-light" onClick={async()=>{try{await apiRequest('/auth/logout',{method:'POST'});}catch{}localStorage.removeItem('campusbite-session');setAuthToken('');setSwiggyFavorites([]);setPage('Home');setAuthMode('');setAuthLoading(false);}}>Sign out</button>
            <small className="prototype-copy">Prototype onboarding · Verification is simulated for this demo.</small>
          </div>
          <div className="recommendation"><span className="section-kicker">PICKED FOR YOU <Sparkles size={13}/></span><h3>Made for your kind of meal.</h3><p>Simple, transparent recommendations based on your saved budget and food preference.</p>
            {recommendations.slice(0,2).map(({offer:o,reason})=><div className="rec-row" key={o.id}><img src={o.image} alt={o.name} onError={e=>{e.target.style.display='none'}}/><div><b>{o.name}</b><small>{reason}</small></div><strong>₹{o.tiers[0].price}</strong></div>)}
            {recommendations.length===0&&<p>No meals match your saved preference and budget.</p>}
          </div>
        </main>
      )}
      {(page==='BatchBite'||page==='My Groups'||page==='My Orders')&&(
        <>
          {page==='BatchBite'&&restaurantContext&&<main className="page-main ir-transfer"><section className="bb-menu-section"><div className="bb-list-head"><div><span className="section-kicker">FROM HOME · INDIARESTROS</span><h2>{restaurantContext.restaurant.name}</h2><p>{restaurantContext.restaurant.address||[restaurantContext.restaurant.locality,restaurantContext.restaurant.city].filter(Boolean).join(', ')||'Anna University, Chennai'} · Restaurant and menu selection carried from discovery.</p></div><button className="bb-outline" onClick={()=>setRestaurantContext(null)}>Clear selection</button></div><div className="ir-transfer-menu">{restaurantContext.menu.length?restaurantContext.menu.map((item,index)=><article key={item.id||item.menu_item_id||`${item.name}-${index}`}><div><b>{item.name}</b>{item.description&&<small>{item.description}</small>}<small>Menu listing · availability not confirmed</small></div>{item.price!=null&&<strong>₹{Number(item.price).toLocaleString('en-IN')}</strong>}</article>):<p>No menu items are listed for this restaurant.</p>}</div></section></main>}
          <BatchBite page={page} api={API+'/batchbite'} swiggyOrdersApi={API+'/swiggy/orders'} swiggyAddressesApi={API+'/swiggy/addresses'} profile={profile} token={authToken} notify={notify} navigate={go} favorites={favorites} onFavorite={toggleFavorite} initialQuery={query} initialOfferId={launchOffer} initialOfferMode={launchOfferMode} onInitialOfferConsumed={()=>setLaunchOffer('')} restaurantLocation={restaurantLocation} initialIndiaRestrosOrder={restaurantOrderDraft} onIndiaRestrosOrderTransferred={markIndiaRestroOrderTransferred}/>
        </>
      )}

      {/* ── SWIGGY-STYLE FOOTER ── */}
      <footer>
        <div className="footer-main">
          <div className="brand footer-brand">
            <span className="brand-mark">{icon(Utensils,18)}</span>
          <span>Campus<span className="orange">Bite</span><small>Eat Together. Save Together. Connect Together.</small></span>
          </div>
          <p>A campus food community concept.<br/>Made for good meals and new connections.</p>
          <div className="footer-links">
            <button onClick={()=>go('BatchBite')}>BatchBite</button>
            <button onClick={()=>go('Smart Meals')}>Smart Meals</button>
            <button onClick={()=>go('Food Buddy')}>Food Buddy</button>
            <button onClick={()=>go('My Orders')}>My Orders</button>
            <button onClick={()=>go('Profile')}>Your profile</button>
          </div>
        </div>
        <div className="footer-bottom">
          <span>CampusBite · Hackathon prototype</span>
          <span>Restaurant browsing uses mock Swiggy tool data · no live Swiggy connection or orders</span>
        </div>
      </footer>

      {authToken&&<nav className="mobile-bottom-nav" aria-label="Primary navigation">
        {[["Home",HomeIcon],["BatchBite",Utensils],["Food Buddy",Users],["My Orders",ClipboardList],["Profile",UserRound]].map(([label,IconComponent])=><button key={label} className={page===label?'active':''} aria-current={page===label?'page':undefined} onClick={()=>go(label)}><IconComponent size={19} strokeWidth={1.8}/><span>{label==='My Orders'?'Orders':label}</span></button>)}
      </nav>}
      {toast&&<div className="toast"><span>{icon(Check,16)}</span>{toast}</div>}
      {modal==='createSession'&&<Modal onClose={()=>setModal('')}><CreateSession onCreate={createSession} busy={sessionSubmitting}/></Modal>}
      {modal==='menu'&&(
        <Modal onClose={()=>setModal('')}>
          <div className="mobile-nav">
            {['Home','BatchBite','Smart Meals','Food Buddy','My Orders','My Groups','Profile'].map(p=>(
              <button key={p} onClick={()=>{setModal('');go(p)}}>{p}<ChevronRight size={16}/></button>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}

function PageTitle({kicker,title,sub}){
  return(
    <div className="page-title">
      <span className="section-kicker">{kicker}</span>
      <h1>{title}</h1>
      <p>{sub}</p>
    </div>
  );
}

function MealCard({offer:o,onJoin,onOrder,saved,onFavorite}){
  const best=o.tiers[0];
  return(
    <article className="meal-card" data-reveal>
      <div className="meal-photo">
        <img
          src={imageForOffer(o)}
          alt={o.name}
          onError={fallbackFoodImage}
        />
        <span className="surplus-tag"><Leaf size={11}/> SURPLUS PICK</span>
        <button className={'heart'+(saved?' saved':'')} aria-label={saved?'Remove saved meal':'Save meal'} aria-pressed={saved} onClick={onFavorite}><Heart size={16} fill={saved?'currentColor':'none'}/></button>
      </div>
      <div className="meal-info">
        <div className="restaurant-line">
          <span>{o.restaurant}</span>
        </div>
        <h3>{o.name}</h3>
        <div className="meal-meta">
          <span><MapPin size={12}/>{o.area}</span>
          <span><Clock size={12}/>{o.ends.replace('Collect by ','By ')}</span>
        </div>
        <div className="meal-prices">
          <div><strong>₹{best.price}</strong><del>₹{o.original}</del><small>from</small></div>
          <span className="servings">{o.available} left</span>
        </div>
        <div className="home-meal-actions">
          <button className="meal-action home-order-action" onClick={onOrder}>Order now <ArrowRight size={15}/></button>
          <button className="meal-action home-group-action" onClick={onJoin}><Users size={15}/> Group order</button>
        </div>
      </div>
    </article>
  );
}

function SwiggySavedFavorite({favorite,onRemove}){
  const image=favorite.currentImageUrl||favorite.imageUrl||favorite.restaurantDetails?.imageUrl;
  const availabilityLabel=favorite.availability==='available'
    ? 'Available for Swiggy delivery'
    : favorite.availability==='unavailable'
      ? 'Currently unavailable'
      : 'Availability not verified';
  return(
    <article className="swiggy-saved-card" data-reveal>
      <div className="swiggy-saved-image">
        {image?<img src={image} alt={favorite.name} onError={fallbackFoodImage}/>:<span>🍽️</span>}
        <span className="swiggy-saved-kind">{favorite.itemType==='dish'?'DISH':'RESTAURANT'}</span>
      </div>
      <div className="swiggy-saved-content">
        <span className="swiggy-saved-source">{favorite.sourceMode==='mock'?'ILLUSTRATIVE SWIGGY MOCK':'SWIGGY FOOD'}</span>
        <h3>{favorite.name}</h3>
        {favorite.itemType==='dish'&&<small>{favorite.restaurantName}</small>}
        {favorite.itemType==='restaurant'&&<small>{(favorite.restaurantDetails?.cuisines||[]).join(', ')||favorite.restaurantDetails?.areaName||'Restaurant listing'}</small>}
        <p className={favorite.availability==='unavailable'?'unavailable':''}>{availabilityLabel}</p>
        {favorite.availabilityNote&&<small>{favorite.availabilityNote}</small>}
        {favorite.itemType==='dish'&&(favorite.currentPrice??favorite.price)!==undefined&&<strong>₹{favorite.currentPrice??favorite.price}</strong>}
        <button type="button" className="swiggy-saved-remove" onClick={onRemove}><Heart size={14} fill="currentColor"/> Remove favorite</button>
      </div>
    </article>
  );
}

function SessionCard({session:s,joined,onJoin,leave}){
  const closed=s.status==='closed';
  const cancelled=s.status==='cancelled';
  const full=s.people>=s.capacity;
  return(
    <article className="session-card">
      <div className="session-top">
        <span className="session-emoji">{s.emoji||'🍽️'}</span>
        <span className={full?'capacity full':'capacity'}>
          {cancelled?'CANCELLED':closed?'CLOSED':full?'FULL':`${s.people} / ${s.capacity} spots`}
        </span>
      </div>
      <div className="session-tags"><span>{s.cuisine}</span><span>{s.tag}</span></div>
      <h3>{s.title}</h3>
      <div className="session-detail"><MapPin size={13}/><span>{s.restaurant}</span></div>
      <div className="session-detail"><CalendarDays size={13}/><span>{s.time}</span></div>
      <div className="session-bottom">
        <div className="member-stack">
          {s.members.slice(0,3).map((m,i)=><i key={m} style={{zIndex:4-i}}>{m[0]}</i>)}
          {s.people>3&&<i>+{s.people-3}</i>}
          <span>Up to ₹{s.budget}</span>
        </div>
        <button className={joined?'joined-btn':'join-btn'} disabled={!joined&&(closed||cancelled||full)} onClick={onJoin}>
          {joined?(leave?'Leave':"You're in ✓"):cancelled?'Cancelled':closed?'Closed':full?'Full':'Join table'}
        </button>
      </div>
    </article>
  );
}

function Modal({children,onClose}){
  return(
    <div className="modal-backdrop" onMouseDown={e=>e.target===e.currentTarget&&onClose()}>
      <div className="modal">
        <button className="modal-close" onClick={onClose}><X size={18}/></button>
        {children}
      </div>
    </div>
  );
}

function CreateSession({onCreate,busy}){
  const[form,setForm]=useState({title:'',restaurant:'',cuisine:'North Indian',budget:150,time:'Today · 7:30 PM',capacity:5,tag:'Come say hello',emoji:'🍽️'});
  return(
    <form className="create-form" onSubmit={e=>{e.preventDefault();onCreate(form)}}>
      <span className="section-kicker">OPEN A TABLE</span>
      <h2>Make room for one more.</h2>
      <p>Pick a public spot on campus and invite fellow students.</p>
      <label>What kind of dinner?<input required placeholder="e.g. First-year food buddies" value={form.title} onChange={e=>setForm({...form,title:e.target.value})}/></label>
      <label>Public restaurant meeting spot<input required placeholder="e.g. Café Mocha, Anna University, Chennai" value={form.restaurant} onChange={e=>setForm({...form,restaurant:e.target.value})}/></label>
      <div className="form-pair">
        <label>Cuisine
          <select value={form.cuisine} onChange={e=>setForm({...form,cuisine:e.target.value})}>
            <option>North Indian</option><option>South Indian</option><option>Italian</option><option>Any cuisine</option><option>Chinese</option>
          </select>
        </label>
        <label>Budget per person (₹)<input type="number" min="1" value={form.budget} onChange={e=>setForm({...form,budget:e.target.value})}/></label>
      </div>
      <div className="form-pair">
        <label>Date & time
          <select value={form.time} onChange={e=>setForm({...form,time:e.target.value})}>
            <option>Today · 7:30 PM</option><option>Today · 8:00 PM</option><option>Today · 8:30 PM</option><option>Tomorrow · 7:00 PM</option><option>Tomorrow · 8:00 PM</option>
          </select>
        </label>
        <label>Table size
          <select value={form.capacity} onChange={e=>setForm({...form,capacity:e.target.value})}>
            <option value="3">3 students</option><option value="4">4 students</option><option value="5">5 students</option><option value="6">6 students</option>
          </select>
        </label>
      </div>
      <div className="verification"><Check size={14}/> Demo account · Public venue · You can leave anytime</div>
      <button className="btn-primary wide" disabled={busy}>{busy?'Opening…':'Open your table'} <ArrowRight size={16}/></button>
    </form>
  );
}

function AuthScreen({onAuth,onBack,initialMode='login'}){
  const[mode,setMode]=useState(initialMode);
  const[form,setForm]=useState({name:'',email:'',password:'',college:''});
  const[busy,setBusy]=useState(false);
  const[error,setError]=useState('');
  async function submit(e){
    e.preventDefault();setBusy(true);setError('');
    try{
      const response=await fetch(`${API}/auth/${mode}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(form)});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||'Could not sign in.');
      onAuth(data);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <main className="auth-page">
    <section className="auth-visual" aria-label="CampusBite shared dining">
      <img className="auth-visual-main" src={BIRYANI_IMAGE} alt="A colourful shared biryani meal" onError={fallbackFoodImage}/>
      <div className="auth-visual-shade"/>
      <img className="auth-visual-secondary" src={CATEGORIES[1].img} alt="Freshly baked pizza to share" onError={fallbackFoodImage}/>
      <button type="button" className="auth-brand" onClick={onBack}><span className="brand-mark">{icon(Utensils,18)}</span><b>Campus<span className="orange">Bite</span></b></button>
      <div className="auth-visual-caption"><span className="section-kicker">GOOD FOOD. GREAT COMPANY.</span><h2>{mode==='login'?'Your next great meal starts here.':'Make campus feel a little more like home.'}</h2><p>Discover good food, meet your people, and make more of every meal.</p></div>
    </section>
    <section className="auth-panel">
      <button type="button" className="auth-back" onClick={onBack}><ArrowRight size={15}/> Back to home</button>
      <div className="auth-form-wrap">
        <span className="section-kicker">{mode==='login'?'WELCOME BACK':'JOIN THE TABLE'}</span>
        <h1>{mode==='login'?'Sign in to CampusBite':'Create your account'}</h1>
        <p className="auth-intro">{mode==='login'?'Pick up where your next meal plans left off.':'Your campus food community is just a few details away.'}</p>
        <form className="auth-form" onSubmit={submit}>
          {mode==='register'&&<><label>Your name<input required minLength="2" maxLength="80" autoComplete="name" value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></label><label>College (optional)<input maxLength="120" autoComplete="organization" value={form.college} onChange={e=>setForm({...form,college:e.target.value})}/></label></>}
          <label>Email<input required type="email" autoComplete="email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/></label>
          <label>Password<input required type="password" minLength="10" autoComplete={mode==='login'?'current-password':'new-password'} value={form.password} onChange={e=>setForm({...form,password:e.target.value})}/></label>
          {error&&<p role="alert" className="auth-error">{error}</p>}
          <button className="btn-primary auth-submit" disabled={busy}>{busy?'Please wait…':mode==='login'?'Sign in':'Create account'} <ArrowRight size={16}/></button>
        </form>
        <div className="auth-switch">{mode==='login'?"New to CampusBite?":"Already have an account?"}<button type="button" disabled={busy} onClick={()=>{setMode(mode==='login'?'register':'login');setError('');}}>{mode==='login'?'Create an account':'Sign in'}</button></div>
        <small className="auth-disclaimer">Demo account authentication. Student or college status is not verified.</small>
      </div>
    </section>
  </main>;
}
