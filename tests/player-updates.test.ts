import {beforeAll,beforeEach,afterEach,describe,afterAll,it,expect,vi} from 'vitest';
const cache=vi.hoisted(()=>({entries:new Map(),checking:false,ready:Promise.resolve()}));
vi.mock('../src/cache',()=>({downloads:{touch:async()=>{},entries:cache.entries,overviewSnapshot:()=>({checking:cache.checking}),whenReady:()=>cache.ready}}));
let player:typeof import('../src/player')['player'];
beforeAll(async()=>{
  vi.stubGlobal('Audio',class extends EventTarget {volume=1;currentTime=0;duration=240;playbackRate=1;src='';paused=true;getAttribute(){return this.src||null;}removeAttribute(){this.src='';}pause(){this.paused=true;this.dispatchEvent(new Event('pause'));}async play(){this.paused=false;this.dispatchEvent(new Event('playing'));}});
  vi.stubGlobal('localStorage',{getItem:()=>null,setItem:()=>{},removeItem:()=>{}});vi.stubGlobal('navigator',{onLine:true});
  vi.stubGlobal('window',new EventTarget());vi.stubGlobal('document',new EventTarget());
  ({player}=await import('../src/player'));
});
afterAll(()=>vi.unstubAllGlobals());
beforeEach(()=>{player.clear();cache.entries.clear();cache.checking=false;cache.ready=Promise.resolve();vi.stubGlobal('navigator',{onLine:true});});
it('publishes time to the player without changing the library subscription',()=>{
  const library=player.viewSnapshot();let changes=0;
  const stop=player.subscribe(()=>{if(player.viewSnapshot()!==library)changes++;});
  for(let time=1;time<=240;time++){player.audio.currentTime=time/4;player.audio.dispatchEvent(new Event('timeupdate'));}
  expect(player.snapshot().time).toBe(60);expect(changes).toBe(0);expect(player.viewSnapshot()).toBe(library);
  player.audio.dispatchEvent(new Event('playing'));expect(player.viewSnapshot().playing).toBe(true);expect(changes).toBe(1);stop();
});
const library={user:{id:'test',name:'test'},tracks:[{id:'one',title:'one',artist:'',album:'',duration:240,size:4,mime:'audio/mpeg',cover:false,createdAt:''}],playlists:[],favorites:[]};
it('continues an offline play request once cache reconciliation completes',async()=>{
  vi.stubGlobal('navigator',{onLine:false});let ready!:()=>void;cache.checking=true;cache.ready=new Promise(resolve=>{ready=resolve;});player.setLibrary(library);player.playList(['one']);
  expect(player.snapshot().id).toBeNull();cache.entries.set('one',{});cache.checking=false;ready();await cache.ready;await Promise.resolve();expect(player.snapshot()).toMatchObject({id:'one',playing:true});
  // A restored track may have no media source yet when the play button is tapped.
  player.audio.pause();player.audio.removeAttribute('src');cache.checking=true;cache.ready=new Promise(resolve=>{ready=resolve;});player.toggle();cache.checking=false;ready();await cache.ready;await Promise.resolve();expect(player.snapshot().playing).toBe(true);
});
it('does not start deferred offline playback after the player is cleared',async()=>{
  vi.stubGlobal('navigator',{onLine:false});let ready!:()=>void;cache.checking=true;cache.ready=new Promise(resolve=>{ready=resolve;});player.setLibrary(library);player.playList(['one']);player.clear();cache.entries.set('one',{});cache.checking=false;ready();await cache.ready;await Promise.resolve();expect(player.snapshot()).toMatchObject({id:null,playing:false});expect(player.audio.getAttribute('src')).toBeNull();
});

it('starts a fresh play on repeat and track changes',()=>{
  const clock=vi.spyOn(performance,'now');
  const counts:string[]=[];
  const stop=player.subscribeToCountedPlays(id=>counts.push(id));
  const tracks=[library.tracks[0],{...library.tracks[0],id:'two'}];
  const advance=(position:number,now:number)=>{
    clock.mockReturnValue(now);
    player.audio.currentTime=position;
    player.audio.dispatchEvent(new Event('timeupdate'));
  };
  try{
    clock.mockReturnValue(0);
    player.audio.currentTime=0;
    player.setLibrary({...library,tracks});
    player.playList(['one','two']);
    advance(25,25000);
    player.next();
    advance(30,30000);
    expect(counts).toEqual([]);
    advance(55,55000);
    expect(counts).toEqual(['two']);
    player.repeat();
    player.audio.dispatchEvent(new Event('ended'));
    advance(29,84000);
    expect(counts).toEqual(['two']);
    advance(30,85000);
    expect(counts).toEqual(['two','two']);
  }finally{
    stop();
    clock.mockRestore();
  }
});

describe('sleep timer',()=>{
  const tracks=[library.tracks[0],{...library.tracks[0],id:'two'}];
  beforeEach(()=>{
    vi.useFakeTimers();
    player.setLibrary({...library,tracks});
  });
  afterEach(()=>{
    player.clear();
    vi.useRealTimers();
  });

  it('uses wall time across pauses and track changes, and resumes at the saved position',()=>{
    player.playList(['one','two']);
    player.setSleepCountdown(1);
    vi.advanceTimersByTime(20_000);
    player.toggle();
    vi.advanceTimersByTime(20_000);
    player.next();
    player.audio.currentTime=16;
    vi.advanceTimersByTime(19_999);
    expect(player.snapshot().playing).toBe(true);
    vi.advanceTimersByTime(1);
    expect(player.snapshot()).toMatchObject({id:'two',time:16,playing:false});
    expect(player.sleepTimerSnapshot()).toBeNull();
    player.audio.dispatchEvent(new Event('ended'));
    expect(player.snapshot().id).toBe('two');
    player.toggle();
    expect(player.snapshot()).toMatchObject({id:'two',time:16,playing:true});
  });

  it('replaces, cancels and clears timers without leaving a scheduled pause',()=>{
    player.playList(['one','two']);
    player.setSleepCountdown(1);
    player.setSleepCountdown(2);
    for(const invalid of [0,241,1.5,NaN])player.setSleepCountdown(invalid);
    vi.advanceTimersByTime(60_000);
    expect(player.snapshot().playing).toBe(true);
    player.stopAfterTrack();
    vi.advanceTimersByTime(60_000);
    expect(player.sleepTimerSnapshot()).toMatchObject({mode:'trackEnd'});
    player.setSleepCountdown(240);
    player.cancelSleepTimer();
    vi.advanceTimersByTime(240*60_000);
    expect(player.snapshot().playing).toBe(true);
    player.setSleepCountdown(15);
    player.clear();
    expect(player.sleepTimerSnapshot()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    player.stopAfterTrack();
    expect(player.sleepTimerSnapshot()).toBeNull();
  });

  it.each(['sequence','shuffle','repeat'])('stops at track end in %s playback',mode=>{
    player.playList(['one','two']);
    if(mode==='shuffle')player.shuffle();
    if(mode==='repeat')player.repeat();
    player.stopAfterTrack();
    player.audio.currentTime=240;
    player.audio.dispatchEvent(new Event('ended'));
    expect(player.snapshot()).toMatchObject({id:'one',time:240,playing:false});
    expect(player.sleepTimerSnapshot()).toBeNull();
  });

  it('cancels the end-of-track setting when switching or removing the current song',()=>{
    player.playList(['one','two']);
    player.stopAfterTrack();
    player.next();
    expect(player.sleepTimerSnapshot()).toBeNull();
    player.audio.dispatchEvent(new Event('ended'));
    expect(player.snapshot()).toMatchObject({id:'one',playing:true});
    player.stopAfterTrack();
    player.setLibrary({...library,tracks:[]});
    expect(player.sleepTimerSnapshot()).toBeNull();
  });

  it.each(['pageshow','visibilitychange','timeupdate','ended'])('checks the deadline on %s after suspension',event=>{
    player.playList(['one','two']);
    player.setSleepCountdown(1);
    vi.setSystemTime(Date.now()+65_000);
    const target=event==='pageshow'?window:event==='visibilitychange'?document:player.audio;
    target.dispatchEvent(new Event(event));
    expect(player.sleepTimerSnapshot()).toBeNull();
    expect(player.snapshot()).toMatchObject({id:'one',playing:false});
  });

  it.each(['timeout','cache ready'])('discards pending offline playback when %s runs first',async first=>{
    vi.stubGlobal('navigator',{onLine:false});
    let ready!:()=>void;
    cache.checking=true;
    cache.ready=new Promise(resolve=>{ready=resolve;});
    player.setSleepCountdown(1);
    player.playList(['one']);
    if(first==='timeout')vi.advanceTimersByTime(60_000);
    else vi.setSystemTime(Date.now()+60_000);
    cache.entries.set('one',{});
    cache.checking=false;
    ready();
    await cache.ready;
    expect(player.snapshot()).toMatchObject({id:null,playing:false});
    expect(player.sleepTimerSnapshot()).toBeNull();
    player.playList(['one']);
    expect(player.snapshot().playing).toBe(true);
  });
});
