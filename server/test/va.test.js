import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { act, choices, createGame, view, bot } from '../src/game.js';
const rows = JSON.parse(readFileSync(new URL('../data/va/cards.json', import.meta.url)));
const entities = Object.values(Object.groupBy(rows, c => c.entityNumber)).map(g => g[0]);
let next = 200;
const card = row => ({ ...Object.fromEntries(['type', 'attack', 'defense', 'name', 'cost'].map(k => [k, row[k]])), key: next++, id: row.cardNumber });
const b = n => card(entities.find(c => c.entityNumber === 'KGND/001B-' + String(n).padStart(3, '0')));
function setup() {
    const deck = [...Array.from({ length: 50 }, () => b(12)), ...rows.filter(c => c.type === 'Partner').slice(0, 3).map(card)];
    deck[0] = card(rows.find(c => c.type === 'Character' && c.cost <= 2));
    const g = createGame([deck, deck], 5);
    assert.ok(g.va);
    g.turn = 2;
    g.phase = 'main';
    for (const p of g.players) {
        p.entry = p.deck.pop();
        p.energy = [...p.hand.splice(0), ...p.deck.splice(-14)];
        p.hand = p.deck.splice(-3);
        p.retire = p.deck.splice(-5);
        p.members = [b(12), b(12), null];
        p.waiting = [b(12), b(96)];
        p.rebirth = [b(96)];
    }
    return g;
}
function choose(g, kind) {
    const index = choices(g).findIndex(a => a.kind === kind);
    assert.ok(index >= 0, kind);
    act(g, g.actor, g.version, index);
}
function finish(g) {
    for (let i = 0; g.pending && i < 40; i++) {
        const saved = JSON.parse(JSON.stringify(g));
        assert.equal(view(g, 1 - g.actor).actions.length, 0);
        act(saved, saved.actor, saved.version, 0);
        act(g, g.actor, g.version, 0);
        assert.equal(JSON.stringify(saved), JSON.stringify(g));
    }
    assert.ok(!g.pending);
}
test('activation precedes face-down transformation and preserves prior frame',()=>{
    const g=setup(),c=b(19),frames=[]
    g.players[0].members[0]=c
    act(g,0,g.version,choices(g).findIndex(a=>a.source===c.key),(kind,target,state=g)=>{
        frames.push({kind,target,...view(state,0,true)})
    })
    assert.deepEqual(frames.map(f=>f.kind),['activate','flip','step'])
    assert.equal(frames[0].target.key,c.key)
    assert.equal(frames[0].players[0].members[0].mask,undefined)
    assert.deepEqual(frames[1].players[0].members[0].mask,[1,1,1])
})
test('response prompts expose only legal hand cards to the decision maker',()=>{
    for(const block of [true,false]){
        const g=setup(),p=g.players[0],d=g.players[1],c=b(block?27:88)
        d.hand.push(c)
        if(block)g.phase='attack'
        else p.deck.push(b(21))
        choose(g,block?'attack':'move')
        if(!block)act(g,0,g.version,0)
        const {actions}=view(g,1)
        assert.equal(actions.length,2)
        assert.equal(actions[0].response,block?'阻挡':'取消')
        assert.equal(actions[0].candidate.key,c.key)
        assert.equal(actions[0].candidate.field,false)
        assert.equal(actions[1].candidate,undefined)
        assert.deepEqual(view(g,0).actions,[])
        const frames=[]
        act(g,1,g.version,0,(kind,target)=>{if(kind==='activate'){
            assert.ok(target.effectText.startsWith(block?'【ブロッカー】':'【キャンセル】'))
            frames.push(target.key)
        }})
        assert.deepEqual(frames,[c.key])
    }
})
test('waiting and Rebirth skills use instance keys; single off-board choice survives reload',()=>{
    const g=setup(),p=g.players[0],x=b(94),y=b(23)
    p.waiting.push(y);p.rebirth.push(x)
    const skills=choices(g).filter(a=>a.kind==='skill')
    assert.ok(skills.some(a=>a.zone==='waiting'&&a.source===y.key))
    assert.ok(skills.some(a=>a.zone==='rebirth'&&a.source===x.key))
    p.energy=p.energy.filter(c=>c.type!=='Partner').concat(p.energy[0])
    act(g,0,g.version,choices(g).findIndex(a=>a.source===y.key))
    const saved=JSON.parse(JSON.stringify(g))
    assert.equal(view(saved,0).actions[0].candidate.key,p.energy.at(-1).key)
    assert.equal(view(saved,1).prompt,undefined)
})
test('all VA spark and activation routes including parallel prints', () => {
    let sparks = 0, skills = 0;
    for (const row of rows)
        for (const line of row.effect.split('\n')) {
            const g = setup(), p = g.players[0], c = card(row);
            if (line.startsWith('【スパーク】')) {
                p.deck.push(c);
                choose(g, 'move');
                finish(g);
                sparks++;
            }
            else if (line.startsWith('【起】')) {
                if (line.includes('【メンバー】'))
                    p.members[0] = c;
                else if (line.includes('【手札】'))
                    p.hand.push(c);
                else if (line.includes('【控え室】'))
                    p.waiting.push(c);
                else if (c.type === 'Rebirth')
                    p.rebirth.push(c);
                else
                    p.entry = c;
                const index = choices(g).findIndex(a => a.source === c.key);
                assert.ok(index >= 0, row.cardNumber);
                act(g, 0, g.version, index);
                finish(g);
                skills++;
            }
            else
                continue;
            assert.ok(g.events.some(x => x.text === '发动 · ' + c.name), row.cardNumber);
        }
    assert.ok(sparks >= 52 && skills >= 25);
});
test('seventh retire can recover before defeat', () => {
    const g = setup(), p = g.players[0];
    p.retire.push(b(12), b(12));
    p.deck.push(b(95));
    choose(g, 'move');
    finish(g);
    assert.equal(g.players[0].retire.length, 6);
    assert.equal(g.result, null);
});
test('block stops damage but not partner attack retirement', () => {
    for (const kind of ['attack', 'pa']) {
        const g = setup();
        g.phase = 'attack';
        g.players[1].hand = [b(27)];
        choose(g, kind);
        assert.equal(g.actor, 1);
        finish(g);
        assert.equal(g.players[1].damage, 0);
        assert.equal(g.players[1].retire.length, kind === 'pa' ? 6 : 5);
    }
});
test('counter-cancel restores draw, isolated from next spark', () => {
    const g = setup(), p = g.players[0];
    p.deck.push(b(21));
    p.hand = [b(101)];
    g.players[1].hand = [b(88)];
    choose(g, 'move');
    act(g, 0, g.version, 0);
    act(g, 0, g.version, 1);
    finish(g);
    assert.equal(g.players[0].hand.length, 1);
    assert.equal(g.players[0].hand[0].id, b(12).id);
    assert.equal(g.players[1].hand.length, 0);
});
test('Q233 effect placement bypasses spark and Q386 short reveals stay in deck', () => {
    const g=setup(),p=g.players[0]
    p.members[0]=b(1)
    p.members[1]=b(11)
    p.retire=[b(5),b(6),b(7)]
    p.deck=[b(12),b(21)]
    const hand=p.hand.length
    choose(g,'skill')
    finish(g)
    assert.equal(g.players[0].entry.id,b(21).id)
    assert.equal(g.players[0].hand.length,hand)
    assert.ok(g.players[0].deck.length>0)
})
test('Q137 entry movement ability precedes refill',()=>{
    const g=setup(),p=g.players[0]
    p.entry=b(44)
    p.deck.push(b(21))
    choose(g,'move')
    finish(g)
    assert.equal(g.players[0].energy.length,p.energy.length+1)
    assert.ok(g.events[0].text.includes(p.entry.name))
    assert.equal(g.players[0].hand.length,p.hand.length+1)
})
test('Q239 soul selection is scoped to the current activation',()=>{
    const g=setup(),p=g.players[0]
    p.entry.souls=[b(21)]
    p.rebirth=[b(94)]
    p.deck.push(b(12),b(12))
    choose(g,'skill')
    finish(g)
    assert.equal(g.players[0].entry.souls.length,3)
    assert.equal(g.players[0].hand.length,p.hand.length)
})
test('mixed VA decks conserve all instances across 80 seeded games', () => {
    const all = entities.map(card), pool = t => all.filter(c => c.type === t);
    let seed = 25;
    const rnd = n => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) % n);
    const deck = () => ['Character', 'Rebirth', 'Partner'].flatMap((t, i) => Array.from({ length: [42, 8, 3][i] }, (_, j) => pool(t)[j ? rnd(pool(t).length) : 0]));
    for (let i = 0; i < 80; i++) {
        const g = createGame([deck(), deck()], i);
        assert.ok(g.va);
        for (let j = 0; j < 500 && !g.result; j++) {
            const l = choices(g), index = g.pending ? rnd(l.length) : g.phase === 'main' && rnd(3) ? rnd(l.length) : bot(g);
            try {
                act(g, g.actor, g.version, index);
                const cards = g.players.flatMap(p => [p.entry, ...p.hand, ...p.members, ...p.deck, ...p.retire, ...p.waiting, ...p.energy, ...p.rebirth].filter(Boolean).flatMap(c => [c, ...c.souls || []]));
                if (cards.length !== 106 || new Set(cards.map(c => c.key)).size !== 106)
                    throw Error('lost ' + cards.length);
            }
            catch (e) {
                console.log(i, j, l[index], g.events.slice(-4));
                throw e;
            }
        }
        if (!g.result)
            throw Error('timeout');
    }
});

test('spark prompts distinguish mandatory, optional and branching effects',()=>{
    for(const n of [21,15,49]){
        const g=setup(),c=b(n)
        g.players[0].deck.push(c)
        choose(g,'move')
        const saved=JSON.parse(JSON.stringify(g))
        const actions=view(saved,0).actions
        assert.equal(actions[0].ability.id,c.id)
        assert.match(actions[0].ability.text,/【スパーク】/)
        assert.deepEqual(actions.map(a=>a.label),n===21?['发动']:n===15?['发动','不发动']:['从休息室选择一名角色登场到成员区','本回合此角色 ATK +4'])
        const frames=[]
        act(saved,0,saved.version,actions.length-1,k=>frames.push(k))
        assert.equal(frames.includes('activate'),n!==15)
        if(n===49)assert.equal(saved.players[0].entry.attack,c.attack+6)
    }
})
test('same card selects the matching activation by zone',()=>{
    const g=setup(),p=g.players[0]
    p.members[0]=b(57)
    p.waiting.push(b(57))
    const skills=choices(g).filter(a=>a.kind==='skill')
    assert.match(skills.find(a=>a.zone==='members').ability.text,/【メンバー】/)
    assert.match(skills.find(a=>a.zone==='waiting').ability.text,/【控え室】/)
})

test('declining a once-per-turn trigger preserves the use and the opposing members',()=>{
    const g=setup(),p=g.players[0]
    p.entry=b(9)
    g.phase='attack'
    g.players[1].retire.pop()
    choose(g,'pa')
    assert.deepEqual(choices(g).map(a=>a.label),['发动','不发动'])
    assert.match(choices(g)[0].ability.text,/【自】.*【ターン１】/)
    act(g,0,g.version,1)
    assert.equal(g.players[0].entry.used,undefined)
    assert.equal(g.players[1].members.filter(Boolean).length,2)
})
