import { readFileSync } from 'node:fs';
const db = new Map(JSON.parse(readFileSync(new URL('../data/va/cards.json', import.meta.url))).filter(c => c.titleIds.includes('va')).map(c => [c.cardNumber, c]));
export const isVA = c => db.has(c.id);
const id = c => c && !c.mask ? db.get(c.id)?.entityNumber.replace('KGND/001B-', '').replace('KGND/001T-', 'T').replace('KGND/PR-', 'P').replace(/^([TP]?)0+/, '$1') : '';
const ch = c => c?.type === 'Character', re = c => c?.type === 'Rebirth', energy = p => p.energy.filter(c => c.type !== 'Partner');
const mem = p => p.members.filter(Boolean), board = p => [...mem(p), ...p.retire], lv = p => board(p).length;
const has = (c, s) => s.split(' ').includes(id(c)), named = (c, s) => c && s.split(' ').some(n => c.name.includes(n));
const distinct = a => new Set(a.map(c => c.name)).size;
const lines = c => c && !c.mask ? db.get(c.id)?.effect.split(/\n(?=【(?:スパーク|自|起|永|ブロッカー|キャンセル)】)/).filter(x => /^【(スパーク|自|起|永|ブロッカー|キャンセル)】/.test(x)) || [] : [];
function ability(c,text){
    return {id:c.id,name:c.name,text,optional:/可以|てもよい|てよい|でよい|【ターン1】/.test(text.normalize('NFKC'))}
}
function effectLine(c,k){
    const tag=k.startsWith('s')?'【スパーク】':k.startsWith('a')?'【起】':'【自】'
    const matches=lines(c).filter(x=>x.startsWith(tag))
    if(k==='2b')return matches[1]
    if(k==='a57w')return matches.find(x=>x.includes('【控え室】'))
    return matches[0]
}
const spark = c => lines(c).some(x => x.startsWith('【スパーク】'));
function valid(p, c, line) {
    const n = line?.normalize('NFKC').match(/本領発揮Lv(\d+)/);
    return (!n || lv(p) >= +n[1]) && (!line?.includes('【Reコンボ】') || p.rebirth.length > 0);
}
const uniqueMembers=p=>lv(p)>=5 && distinct(mem(p))===mem(p).length
export function continuousKeys(g,p){
    if(!g.turn||g.result)return []
    const turn=g.pending?.base?.actor??g.actor
    const active=[]
    const c=p.entry,w=p.waiting.length
    if(ch(c)){
        if((id(c)==='22' && lv(p)>=5 && p.hand.length) ||
           (id(c)==='47' && w>=2) || (id(c)==='T10' && p.rebirth.length && w>=2))active.push(c.key)
        for(const r of p.rebirth){
            if(has(r,'96 P1 100 101 T17 P3') || (g.fight===1 && has(r,'99 95 P2 P5 T18')))active.push(r.key)
        }
    }
    for(const m of mem(p)){
        const n=id(m)
        if((n==='6' && ch(c) && uniqueMembers(p)) ||
           (n==='58' && ch(c) && w>=5) ||
           (n==='62' && g.fight===1 && g.supportKey===m.key && lv(p)>=3 && mem(p).length<3) ||
           (n==='83' && lv(p)>=6) || (n==='85' && turn===p.seat) || n==='90')active.push(m.key)
    }
    return active
}
export function refresh(g) {
    for (const p of g.players) {
        const c = p.entry;
        if (!ch(c))
            continue;
        const w = p.waiting.length;
        let a = c.mask?.[1] ?? db.get(c.id)?.attack ?? c.attack, d = c.mask?.[2] ?? db.get(c.id)?.defense ?? c.defense;
        for (const r of p.rebirth) {
            if (has(r, '96 P1')) {
                a += 2;
                d += 3;
            }
            if (has(r, '100 101 T17 P3')) {
                a++;
                d++;
            }
            if (g.fight === 1)
                a += id(r) === '99' ? 3 : has(r, '95 P2 P5 T18') ? 1 : 0;
        }
        for (const m of mem(p)) {
            if (id(m) === '58') {
                d += Number(w >= 5);
                a += Number(w >= 7);
            }
            if (id(m) === '6' && uniqueMembers(p)) {
                d++;
                a += Number(distinct(board(p)) === lv(p));
            }
        }
        if (id(c) === '22' && lv(p) >= 5)
            a += p.hand.length;
        if (id(c) === '47') {
            a += w >> 1;
            d += w >> 1;
        }
        if (id(c) === 'T10' && p.rebirth.length)
            a += w >> 1;
        c.attack = c.fixed ?? a + (c.plus || 0) + (c.hit || 0);
        c.defense = d + (c.def || 0);
    }
}
const active = { members: '1 19 38 46 55 57 68 69 82 T3 T16', entry: '7 30 37 75 84 T11', waiting: '23 45 51 52 57 T2', hand: '13', rebirth: '94' };
export function extras(g, p) {
    if (g.phase === 'attack')
        return p.entry?.solo && !g.count ? [{ kind: 'solo', label: '无需支援攻击' }] : [];
    const out = [];
    for (const [zone, ids] of Object.entries(active))
        for (const c of [].concat(p[zone]).filter(Boolean)) {
            if (!has(c, ids))
                continue;
            const l = lines(c).find(x => x.startsWith('【起】') && (zone === 'rebirth' || x.includes({ members: '【メンバー】', entry: '【エントリー】', waiting: '【控え室】', hand: '【手札】' }[zone])));
            if (!l || !valid(p, c, l) || l.includes('ターン１') && c.used === g.turn)
                continue;
            const cost = +(l.normalize('NFKC').match(/エネ(\d+)/)?.[1] || 0);
            if (cost > p.energy.filter(x => !x.rest).length || id(c) === '23' && !p.energy.some(x => !x.rest && x.type === 'Partner') || id(c) === '55' && !p.hand.length)
                continue;
            out.push({ kind: 'skill', source: c.key, zone, cost, ability:ability(c,l), label: '发动 ' + c.name + ' · ' + ({ members: '成员', entry: '前排', waiting: '休息室', hand: '手牌', rebirth: 'Rebirth' }[zone]) + ' #' + c.key });
        }
    return out;
}
// Replay a single command from its pre-action snapshot with validated choices.
const pause = Symbol(), finished = Symbol();
export function resolve(g, action, paid, emit, api) {
    const base = g.pending?.base ?? structuredClone(g), answers = g.pending ? [...g.pending.answers, action.index] : [];
    const a = g.pending?.a ?? action, keys = g.pending?.keys ?? paid.map(c => c.key);
    const s = structuredClone(base), turn = s.actor, P = s.players[turn], D = s.players[1 - turn], queue = [];
    const prompts = !g.pending || g.pending.prompts === true;
    const fieldPrompts = !g.pending || g.pending.fieldPrompts === true;
    let cursor = 0, steps = 0;
    function frame(kind, target) {
        if (cursor === answers.length)
            emit?.(kind, target, s);
    }
    const other = p => s.players[1 - p.seat], log = (p, text) => s.events.push({ seat: p.seat, turn: s.turn, text });
    function ask(p, title, options, optional = false, preferPass = false, response = '', ability = null) {
        if (!options.length)
            return;
        if (!ability && !optional && options.length === 1 && (typeof options[0]==='string' ||
            (!fieldPrompts && s.players.some(u=>u.entry===options[0]||u.members.includes(options[0])))))
            return options[0];
        const labels = options.map(x => {
            if (typeof x === 'string')
                return x;
            const zone = other(p).energy;
            if (zone.includes(x) && x.type !== 'Partner')
                return '对方盖放能量 ' + (zone.filter(chOrRe).indexOf(x) + 1);
            const slot = p.members.indexOf(x);
            const opposite = other(p).members.indexOf(x);
            const location = slot >= 0 ? '我方成员 ' + (slot + 1) : opposite >= 0 ? '对方成员 ' + (opposite + 1) : '';
            return location + ' ' + x.name + ' #' + x.key;
        });
        if (optional)
            labels.push(ability?'不发动':'跳过');
        if (cursor === answers.length) {
            const candidates = options.map(x => {
                if(typeof x==='string')return null
                if(other(p).energy.includes(x)&&x.type!=='Partner')return {hidden:true}
                const field=s.players.some(u=>u.entry===x||u.members.includes(x))
                return {key:x.key,id:x.id,name:x.name,type:x.type,field,mask:!!x.mask}
            })
            s.pending = { base, a, keys, answers, title, labels, preferPass, candidates,response,ability,prompts,fieldPrompts };
            s.actor = p.seat;
            throw pause;
        }
        return options[answers[cursor++]];
    }
    const yes = (p, t) => !!ask(p, t, ['确认'], true);
    function draw(p, n = 1, effect = true) { while (n--) {
        p.hand.push(api.top(s, p));
        if (s.result)
            throw finished;
        if (effect) frame('gain', {seat:p.seat});
    } }
    function remove(p, c) {
        if (!c)
            return;
        if (p.entry === c) {
            p.entry = null;
            p.damage = 0;
        }
        else if (p.members.includes(c))
            p.members[p.members.indexOf(c)] = null;
        else
            for (const z of ['waiting', 'hand', 'deck', 'energy', 'retire', 'rebirth', 'souls']) {
                const arr = p[z];
                if (arr?.includes(c)) {
                    arr.splice(arr.indexOf(c), 1);
                    break;
                }
            }
        if (c.souls)
            p.waiting.push(...c.souls);
        const row = db.get(c.id);
        for (const k of ['rest', 'used', 'plus', 'def', 'hit', 'fixed', 'solo', 'shield', 'freeze', 'mask', 'next', 'noBlock', 'noPA', 'later', 'souls', 'blocks', 'attacks'])
            delete c[k];
        if (row)
            Object.assign(c, { name: row.name, attack: row.attack, defense: row.defense, cost: row.cost });
    }
    function move(p, c, z, rest = false, effect = true, revealed = false) {
        if (!c)
            return;
        const old = p.members.includes(c), front = p.entry === c, hand = p.hand.includes(c), prev = p.entry, atk = prev?.attack;
        if (z === 'waiting' && effect && (old || front)) {
            for (const m of mem(p))
                if (id(m) === '24' && named(c, '観鈴'))
                    queue.push([p, m, '24', c]);
            if (old && id(p.entry) === '59')
                queue.push([p, p.entry, '59', c]);
            if (old && id(c) === '2' && source !== p)
                queue.push([p, c, '2b']);
        }
        const shown = z === 'hand' && !c.mask && (old || front || p.waiting.includes(c) || revealed);
        remove(p, c);
        if (z === 'bottom')
            p.deck.unshift(c);
        else if (z === 'entry') {
            if (p.entry)
                move(p, p.entry, 'waiting', false, false);
            p.entry = c;
            if (ch(c)) {
                buff(c, p.next || 0);
                p.next = 0;
                if (hand && id(c) === '13')
                    queue.push([p, c, '13']);
                if (hand && id(c) === '67' && named(prev, '瑚太朗 ポチ'))
                    queue.push([p, c, '67', atk]);
                if (named(c, '栞'))
                    for (const m of mem(p))
                        if (id(m) === '11')
                            queue.push([p, m, '11']);
            }
        }
        else if (z === 'rebirth') {
            if (p === D && mem(P).some(m => id(m) === '85') && p.sets)
                p.waiting.push(c);
            else {
                p.sets = (p.sets || 0) + 1;
                p.rebirth.push(c);
                if (has(c, '97 98'))
                    queue.push([p, c, id(c)]);
            }
        }
        else {
            p[z].push(c);
            if (z === 'energy')
                c.rest = rest || chOrRe(c) && mem(other(p)).some(m => id(m) === '83' && lv(other(p)) >= 6);
        }
        refresh(s);
        if (z === 'hand') frame('gain', shown ? {seat:p.seat,id:c.id} : {seat:p.seat});
        return c;
    }
    const chOrRe = c => ch(c) || re(c);
    function place(p, c, empty = false, rest = false, slot, fromHand = p.hand.includes(c)) {
        if (!c)
            return;
        const options = [0, 1, 2].filter(i => !empty || !p.members[i]);
        if (!options.length)
            return;
        const i = slot ?? options[options.map(j => '成员 ' + (j + 1)).indexOf(ask(p, '放置 ' + c.name, options.map(j => '成员 ' + (j + 1))))];
        const front = p.entry === c;
        remove(p, c);
        if (!ch(c)) {
            p.waiting.push(c);
            return;
        }
        if (p.members[i])
            move(p, p.members[i], 'waiting', false, false);
        p.members[i] = c;
        c.rest = rest;
        if (front && id(c) === '44' || !front && has(c, '37 72 73 80 87') || fromHand && id(c) === '93')
            queue.push([p, c, id(c)]);
        refresh(s);
        if (front) frame('move',p.seat);
        return true;
    }
    function buff(c, a, d = 0) { if (c) {
        c.plus = (c.plus || 0) + a;
        c.def = (c.def || 0) + d;
    } }
    let source = P;
    function targets(p, list, character = true) {
        const legal = list.filter(c => c && (!c.shield || !character && c.shield === 'char'));
        const first = legal.filter(c => id(c) === '90' && p.members.includes(c));
        return first.length ? first : legal;
    }
    function cancel(p, card, isCancel = false) {
        for (const player of [P, D]) {
            const x = ask(player, '取消 ' + card.name + '？', player.hand.filter(c => id(c) === '101' || !isCancel && ch(card) && has(c, '4 88 T8')), true, player === p,'取消');
            if (x) {
                activate(player,x,x,lines(x).find(line=>line.startsWith('【キャンセル】')))
                move(player, x, 'waiting');
                log(player, '取消 · ' + x.name);
                if (id(x) === '4')
                    queue.push([player, x, '4']);
                if (cancel(player, x, true)) return false;
                frame('cancelled',{seat:p.seat,key:card.key,id:card.id,name:card.name});
                return true;
            }
        }
        return false;
    }
    function activate(p,c,original=c,text){
        const {key,id,name,type,cost,attack,defense}=c
        frame('activate',{seat:p.seat,key,id,name,type,cost,attack,defense,effectId:original.id,effectText:text,
            zone:p.waiting.includes(c)?'waiting':p.hand.includes(c)?'hand':'board'})
    }
    function run(p, c, k, ref, original = c) {
        source = p;
        const d = other(p), w = p.waiting, h = p.hand, e = p.entry, r = p.retire.length, behind = r > d.retire.length;
        const pick = (l, opt = false, t = '选择目标') => ask(p, c.name + ' · ' + t, l.filter(Boolean), opt);
        const own = (opt = false) => pick(mem(p), opt), enemy = (opt = false, l = mem(d)) => pick(targets(d, l, ch(c)), opt);
        const discard = (x) => move(p, x, 'waiting'), kill = x => move(d, x, 'waiting'), revive = (opt = false) => place(p, pick(w.filter(ch), opt));
        const pay = n => { if (p.energy.filter(x => !x.rest).length < n || !yes(p, '支付 ' + n + ' 能量？'))
            return false; while (n--)
            pick(p.energy.filter(x => !x.rest)).rest = true; return true; };
        const reveal = (u, n) => { const l = u.deck.slice(-n).reverse(); log(u, '公开 ' + l.map(x => x.name).join('、')); return l; };
        const topEnergy = n => { while (n--) {
            const x = api.top(s, p);
            move(p, x, 'energy', true);
            if (s.result)
                throw finished;
        } };
        const line = effectLine(original,k);
        if (!valid(p, original, line))
            return;
        const once=line?.includes('【ターン１】')
        if(once && c.used===s.turn)return
        const modes=['从休息室选择一名角色登场到成员区','本回合此角色 ATK +4']
        let mode
        // Manual skills are confirmed before payment. Legacy snapshots retain their answer order.
        if(!k.startsWith('a')){
            if(prompts && p.seat===0 && line){
                const info=ability(original,line)
                mode=ask(p,c.name,k==='s49'?modes:['发动'],info.optional,false,'',info)
                if(!mode)return
            }else if(once && !yes(p,'发动 '+c.name+'？'))return
        }
        if(once)c.used=s.turn
        activate(p,c,original,line)
        log(p, '发动 · ' + c.name);
        if (k.startsWith('s') && cancel(p, c))
            return;
        let x, y, l, n;
        switch (k) {
            case 's21':
            case 'sT14':
            case '87':
                draw(p);
                break;
            case 's95':
            case 'sP2':
            case 'sP5':
            case 'sT18':
                discard(pick(p.retire));
                break;
            case 's10':
            case 's28':
            case 's39':
            case 's78':
                buff(c, 2, 2);
                break;
            case 's71':
                buff(c, 3, 3);
                break;
            case 's89':
                buff(c, 3);
                break;
            case 's92':
                buff(enemy(false, [d.entry]), -2);
                break;
            case 's25':
                buff(c, r);
                break;
            case 's31':
                n = energy(p).length;
                buff(c, n, n);
                break;
            case 's36':
                buff(c, energy(p).length >> 1);
                break;
            case 's48':
                if (!discard(own(true)))
                    break;
                draw(p);
            case 's60':
                n = w.length >> 1;
                buff(c, n, n);
                break;
            case 's3':
                n = distinct(board(p));
                if (n >= 3)
                    buff(c, 3, 3);
                if (n >= 5)
                    kill(enemy());
                break;
            case 's5':
                if (discard(pick(energy(p), true)))
                    place(p, c);
                break;
            case 's15':
                if (p.members.includes(null) && (mode || yes(p, '移至空席？')))
                    place(p, c, true);
                break;
            case 's7':
                if (behind && discard(pick(h, true)))
                    move(p, pick(w.filter(re)), 'rebirth');
                break;
            case 's8':
                if (discard(own(true)))
                    move(d, enemy(false, [d.entry]), 'bottom');
                break;
            case 's20':
            case 'sT15':
            case '72':
                kill(enemy());
                break;
            case 's26':
                x = pick(h.filter(z => named(z, '観鈴')), true);
                if (x) {
                    move(p, c, 'hand');
                    move(p, x, 'entry');
                    p.misuzu = (p.misuzu || 0) + 1;
                }
                break;
            case 's32':
                move(p, pick(w), 'energy', true);
                break;
            case 's33':
                if (energy(p).length >= 5 && move(p, own(true), 'energy', true))
                    move(d, enemy(), 'energy', true);
                break;
            case 's34':
                move(p, own(true), 'energy', true);
                break;
            case 's35':
                x = enemy();
                if (x)
                    x.rest = true;
                break;
            case 's38':
                mem(p).forEach(discard);
                break;
            case 's42':
                if (move(p, pick(h.filter(chOrRe), true), 'energy', true))
                    buff(c, 2);
                break;
            case 's49':
                if ((mode ?? pick(modes,false,'选择效果')) === modes[0])
                    revive();
                else
                    buff(c, 4);
                break;
            case 's54':
                n = 0;
                for (const u of [P, D])
                    if (move(u, ask(u, '可送一名成员到休息室', mem(u), true), 'waiting'))
                        n++;
                if (n)
                    buff(c, 1, 1);
                break;
            case 's56':
            case 'sT9':
                if (discard(own(true)))
                    buff(c, 0, 2);
                break;
            case 's61':
                x = own(true);
                y = x && pick(p.retire.filter(ch));
                if (y) {
                    n = p.members.indexOf(x);
                    move(p, x, 'retire');
                    place(p, y, false, false, n);
                }
                break;
            case 's63':
                if (discard(pick(h.filter(ch), true)))
                    buff(c, 4, 4);
                break;
            case 's64':
                if (w.length >= 7)
                    kill(enemy());
                break;
            case 's65':
                if (kill(enemy(true, mem(d).filter(z => z.rest)))) {
                    x = pick([...mem(p), ...targets(d, mem(d))]);
                    move(mem(p).includes(x) ? p : d, x, 'waiting');
                }
                break;
            case 's74':
                l = [reveal(p, 1)[0], reveal(d, 1)[0]];
                n = l.filter(spark).length;
                if (n === 2)
                    n += 2;
                buff(c, n, n);
                move(p, l[0], 'bottom');
                move(d, l[1], 'bottom');
                break;
            case 's76':
                if (move(p, own(true), 'bottom'))
                    c.noPA = true;
                break;
            case 's77':
                if (r >= 6) {
                    for (const z of mem(p))
                        move(p, z, 'hand');
                    for (const z of mem(d))
                        if (!z.shield)
                            move(d, z, 'hand');
                }
                break;
            case 's86':
                buff(c, 2);
                c.noBlock = true;
                break;
            case 's87':
                for (n = 0; n < 3; n++)
                    if (!place(p, pick(w.filter(z => named(z, '天使')), true), false, true))
                        break;
                if (board(p).filter(z => named(z, '天使')).length >= 3)
                    for (const z of mem(d))
                        if (!z.shield)
                            z.rest = true;
                break;
            case 's97':
                kill(enemy(false, mem(d).filter(z => z.rest)));
                break;
            case 's98':
                for (n = 0; n < 2; n++)
                    if (!discard(own(true)))
                        break;
                break;
            case 's99':
                topEnergy(2);
                break;
            case 's100':
                revive(true);
                break;
            case 'sP3':
            case 'sT17':
                for (n = 0; n < r; n++)
                    if (!kill(enemy(false, [d.entry, ...mem(d)])))
                        break;
                break;
            case 'a1':
            case 'sT13':
                if (k === 'a1' && distinct(board(p)) < 5)
                    break;
                l = reveal(p, k === 'a1' ? 3 : 2);
                x = pick(l.filter(ch), true);
                if (x) {
                    if (k === 'a1' && pick(['放置到前排', '放置到成员区']) === '放置到前排')
                        move(p, x, 'entry');
                    else
                        place(p, x);
                }
                l.filter(z => z !== x).forEach(discard);
                break;
            case 'a7':
                discard(c);
                p.next = (p.next || 0) + 3;
                break;
            case 'a13':
                log(p, '公开 ' + c.name);
                if (named(e, '名雪')) {
                    move(p, e, 'hand');
                    move(p, c, 'entry');
                }
                break;
            case 'a19':
            case 'aT3':
                x = k === 'a19' ? c : e;
                x.mask = x === c ? [1, 1, 1] : [2, 4, 5];
                x.name = x === c ? '黄色いバンダナ' : '人形';
                x.cost = x.mask[0];
                x.later = x === c ? 'band' : 'drop';
                refresh(s)
                frame('flip',x.key)
                if (x !== c)
                    s.force = true;
                break;
            case 'a23':
                pick(p.energy.filter(z => !z.rest && z.type === 'Partner')).rest = true;
                place(p, c, true);
                break;
            case 'a30':
                if (behind) {
                    move(p, c, 'energy', true);
                    for (n = 0; n < 2; n++)
                        move(p, pick(w), 'energy', true);
                }
                s.force = true;
                break;
            case 'a37':
                x = pick(h.filter(ch));
                if (x) {
                    move(p, c, 'hand');
                    move(p, x, 'entry');
                }
                break;
            case 'a38':
                if (mem(p).length === 1)
                    for (const name of ['あゆ', '静流']) {
                        x = pick(w.filter(z => named(z, name)));
                        if (x) {
                            if (!p.members.includes(null) || pick(['放置到前排', '放置到空席成员区']) === '放置到前排')
                                move(p, x, 'entry');
                            else
                                place(p, x, true);
                        }
                    }
                break;
            case 'a45':
                if (energy(p).length >= 13 && place(p, c)) {
                    move(p, pick(energy(p).filter(ch)), 'entry');
                    while ((x = pick(energy(p).filter(re), true)))
                        move(p, x, 'rebirth');
                }
                break;
            case 'a46':
                move(p, e, 'hand');
                p.next = (p.next || 0) + 2;
                if (mem(p).length === 1)
                    place(p, pick(w.filter(ch), true), true);
                break;
            case 'a51':
            case 'a52':
                if (k === 'a52' || e.cost < d.entry.cost)
                    move(p, c, 'entry');
                break;
            case 'a55':
                discard(c);
                discard(pick(h));
                move(p, pick(w.filter(ch)), 'hand');
                break;
            case 'a57':
                buff(e, 2, 1);
                break;
            case 'a57w':
                if (w.length >= 18)
                    place(p, c, true);
                break;
            case 'a68':
                if (spark(e))
                    queue.push([p, e, 's' + id(e)]);
                break;
            case 'a69':
                move(p, c, 'bottom');
                for (n = 0; n < 2; n++)
                    if (!revive(true))
                        break;
                break;
            case 'a75':
                x = pick(w.filter(ch));
                if (place(p, x))
                    x.shield = 'all';
                break;
            case 'a82':
                move(p, c, 'bottom');
                place(p, pick(w.filter(ch), true), true);
                x = move(p, pick(w.filter(re), true), 'rebirth');
                if (named(x, '数多の綺羅星たちの物語'))
                    buff(e, 1);
                break;
            case 'a84':
                place(p, pick(h.filter(ch), true));
                for (const z of [enemy(), pick(energy(d))])
                    if (z)
                        z.freeze = s.turn + 1;
                break;
            case 'a94':
                l = reveal(p, 2);
                x = pick(l, true);
                y = ch(x) && pick(l.filter(z => z !== x && ch(z)), true);
                for (const z of l)
                    if (z === x || z === y) {
                        remove(p, z);
                        (e.souls ??= []).push(z);
                    }
                    else
                        discard(z);
                l = l.filter(z => (z === x || z === y) && spark(z));
                while ((x = pick(l, true, '发动魂闪光'))) {
                    queue.push([p, e, 's' + id(x), null, x]);
                    l.splice(l.indexOf(x), 1);
                }
                break;
            case 'aT2':
                if (place(p, c, true))
                    draw(p);
                break;
            case 'aT11':
                buff(c, 2);
                break;
            case 'aT16':
                n = p.members.indexOf(c);
                remove(p, c);
                place(p, e, false, false, n);
                move(p, c, 'entry');
                if (r >= 3)
                    buff(c, 4);
                break;
            case '2':
                if (s.fight === 1)
                    c.rest = false;
                break;
            case '2b':
                if (discard(pick(energy(p), true)) && w.includes(c))
                    place(p, c, true);
                break;
            case '4':
                if (w.includes(c) && (mode || yes(p, '横置登场？')))
                    place(p, c, false, true);
                break;
            case '9':
                kill(enemy());
                kill(enemy());
                break;
            case '11':
                if (mem(p).includes(c))
                    discard(c);
                break;
            case '13':
                if (c === e)
                    buff(c, 4);
                break;
            case '67':
                if (c === e) {
                    buff(c, ref);
                    refresh(s);
                    if (c.attack >= 10)
                        c.solo = true;
                }
                break;
            case '14':
                if (behind)
                    ref.hit = (ref.hit || 0) + 1;
                break;
            case '16':
                move(p, pick(mem(p).filter(z => named(z, '名雪')), true), 'bottom');
                break;
            case '17':
                discard(pick(h));
                buff(c, 5);
                if (!h.length)
                    draw(p);
                break;
            case '18':
                if (discard(pick(h, true))) {
                    c.next = true;
                    c.later = 'drop';
                }
                break;
            case '24':
                if (w.includes(ref))
                    move(p, ref, 'hand');
                break;
            case '29':
                if (energy(p).length >= 13 && yes(p, '消耗全部能量？')) {
                    energy(p).forEach(discard);
                    for (const name of ['渚', '汐'])
                        place(p, pick(w.filter(z => named(z, name))));
                    c.fixed = 13;
                    p.ban = true;
                }
                break;
            case '37':
                l = p.deck.slice(-3).reverse();
                ask(p, '查看牌顶 ' + l.map(z => z.name).join('、'), ['继续'], true);
                for (n = 0; n < 2; n++) {
                    x = pick(l.filter(re), true);
                    if (!x)
                        break;
                    log(p, '展示 ' + x.name);
                    move(p, x, 'hand', false, true, true);
                    l.splice(l.indexOf(x), 1);
                }
                while (l.length) {
                    x = pick(l, false, '先选择较上方的牌');
                    move(p, x, 'bottom');
                    l.splice(l.indexOf(x), 1);
                }
                break;
            case '43':
                if (pay(3))
                    move(p, pick(w), 'energy', true);
                break;
            case '44':
                if (mem(p).length === 3)
                    move(p, pick(w.filter(ch)), 'energy', true);
                break;
            case '50':
                if (r >= 6 && yes(p, '成员全部充能？'))
                    for (const z of mem(p))
                        move(p, z, 'energy');
                break;
            case '53':
                if (w.length >= 7 && yes(p, '回牌底保护成员？')) {
                    move(p, c, 'bottom');
                    l = mem(p);
                    for (n = 0; n < 2 && l.length; n++) {
                        x = pick(l);
                        x.shield = 'char';
                        l.splice(l.indexOf(x), 1);
                    }
                }
                break;
            case '59':
                place(p, pick(h.filter(ch), true));
                if (behind && w.includes(ref) && yes(p, '回收 ' + ref.name + '？'))
                    move(p, ref, 'hand');
                break;
            case '70':
                if (yes(p, '回牌底发动？')) {
                    move(p, c, 'bottom');
                    place(p, pick(w));
                    buff(e, 1);
                }
                break;
            case '73':
                if (pay(2)) {
                    for (const u of [P, D]) {
                        l = reveal(u, 2);
                        x = ask(u, '选择设置', l.filter(re));
                        move(u, x, 'rebirth');
                        for (const z of l)
                            if (z !== x)
                                move(u, z, 'waiting');
                    }
                    if (p.rebirth.length)
                        revive(true);
                }
                break;
            case '80':
                buff(e, 1);
                break;
            case '81':
                if (named(ref, '瑚太朗 ポチ 小鳥 篝'))
                    c.hit = (c.hit || 0) + 3;
                break;
            case '89':
                x = pick(energy(d));
                if (x)
                    x.freeze = s.turn + 1;
                break;
            case '93':
                ask(p, '对方手牌 ' + d.hand.map(z => z.name).join('、'), ['继续'], true);
                buff(e, 1);
                break;
            case '97':
                move(p, pick(w.filter(ch), true), 'hand');
                break;
            case '98':
                if (r >= 3)
                    kill(enemy(false, [d.entry, ...mem(d)]));
                break;
            case 'T1':
                if (yes(p, '回牌底加攻？')) {
                    move(p, c, 'bottom');
                    ref.hit = (ref.hit || 0) + 3;
                }
                break;
            case 'T4':
                if (behind) {
                    buff(c, 3);
                    c.later = 'drop';
                }
                break;
            case 'T6':
                topEnergy(1);
                break;
            default: throw Error('未配置能力 ' + k);
        }
    }
    function check() {
        while (!s.result) {
            if (++steps > 300)
                throw Error('效果循环超限');
            refresh(s);
            for (const p of [P, D])
                if (!p.deck.length) {
                    if (!p.waiting.length) {
                        api.lose(s, p, '牌库耗尽');
                        throw finished;
                    }
                    p.deck = p.waiting.splice(0);
                    api.shuffle(s, p.deck);
                }
            if (queue.length) {
                const p = queue.some(t => t[0] === P) ? P : D, l = queue.filter(t => t[0] === p);
                const labels = l.map(([, c, k,,original=c], i) => i + 1 + ' ' + c.name + ' ' + (effectLine(original,k)||k));
                const item = l[labels.indexOf(ask(p, '选择先结算的能力', labels))];
                queue.splice(queue.indexOf(item), 1);
                run(...item);
                continue;
            }
            const p = [P, D].find(u => !ch(u.entry));
            if (!p)
                break;
            if (p.entry) {
                move(p, p.entry, 'rebirth');
                frame('set');
            }
            else {
                frame('vacate', p.seat);
                const c = api.top(s, p);
                if (s.result)
                    throw finished;
                move(p, c, 'entry');
                log(p, '补位 ' + c.name);
                frame('reveal', p.seat);
                if (spark(c))
                    queue.push([p, c, 's' + id(c)]);
            }
        }
        for (const p of [P, D])
            if (p.retire.length >= 7) {
                api.lose(s, p, '退场达到 7 张');
                throw finished;
            }
    }
    function battle() {
        s.phase = 'attack';
        if (id(P.entry) === '17')
            queue.push([P, P.entry, '17']);
        check();
        if (s.turn === 1)
            end();
    }
    function end() {
        s.phase = 'end';
        frame('phase');
        for (let i = 0; i < 50; i++) {
            let again = false;
            for (const p of [P, D]) {
                while (p.misuzu) {
                    p.misuzu--;
                    again = true;
                    if (named(p.entry, '観鈴'))
                        move(p, p.entry, 'waiting');
                }
                for (const x of [p.entry, ...mem(p)])
                    if (x?.later) {
                        again = true;
                        delete x.later;
                        if (x.name === '黄色いバンダナ') {
                            if (yes(p, '放回牌底抽牌？')) {
                                move(p, x, 'bottom');
                                draw(p, mem(p).some(z => named(z, 'ポテト')) ? 3 : 2);
                            }
                            else {
                                const row = db.get(x.id);
                                delete x.mask;
                                Object.assign(x, { name: row.name, cost: row.cost, attack: row.attack, defense: row.defense });
                                refresh(s)
                                frame('flip',x.key)
                            }
                        }
                        else
                            move(p, x, 'waiting');
                    }
            }
            check();
            if (!again)
                break;
        }
        for (const p of [P, D]) {
            p.damage = 0;
            p.sets = 0;
            p.next = 0;
            p.ban = false;
            for (const c of [p.entry, ...mem(p)])
                for (const k of ['plus', 'def', 'hit', 'noBlock', 'noPA', 'fixed', 'attacks', 'blocks', 'next', 'shield', 'solo'])
                    delete c[k];
        }
        P.waiting.push(...P.rebirth.splice(0));
        refresh(s);
        frame('cleanup');
        s.actor = D.seat;
        s.count = 0;
        s.turn++;
        s.phase = 'standby';
        frame('turn');
        for (const c of [...mem(D), ...D.energy, D.entry])
            if (c.freeze !== s.turn)
                c.rest = false;
        draw(D, 1, false);
        frame('draw');
        s.phase = 'energy';
    }
    function attack() {
        const c = P.entry, m = P.members[a.slot], t = D.entry;
        s.count = (s.count || 0) + 1;
        s.fight = s.count;
        if(m)s.supportKey=m.key;
        c.attacks = (c.attacks || 0) + 1;
        const pa = (a.kind === 'pa' || c.next) && !t.noPA;
        delete c.next;
        delete t.noPA;
        if (m) {
            if (!(id(m) === '62' && lv(P) >= 3 && s.count === 1 && mem(P).length < 3))
                m.rest = true;
            if (has(m, '2 14 43 53 T1'))
                queue.push([P, m, id(m), c]);
        }
        if (has(c, '29 81 T4'))
            queue.push([P, c, id(c), m]);
        check();
        let block;
        if (!P.ban && !c.noBlock && !(id(c) === 'T10' && P.rebirth.length && P.waiting.length >= 5 && c.attacks === 1)) {
            block = ask(D, c.name + ' 攻击 ' + c.attack + (pa ? ' · 伙伴攻击' : '') + '，选择阻挡', D.hand.filter(z => has(z, '16 27 40 91 T12') || ch(z) && id(t) === '47' && D.waiting.length >= 5 && (t.blocks || 0) < 2), true,false,'阻挡');
            if (block) {
                activate(D,block,block,lines(block).find(line=>line.startsWith('【ブロッカー】')) || '【ブロッカー】')
                if (!has(block, '16 27 40 91 T12'))
                    t.blocks = (t.blocks || 0) + 1;
                move(D, block, 'waiting');
                if (id(block) === '16')
                    queue.push([D, block, '16']);
                check();
            }
        }
        delete c.noBlock;
        if (!block)
            D.damage += Math.max(0, c.attack);
        log(P, (pa ? '伙伴攻击' : '攻击') + (block ? ' · 阻挡' : ' · ' + c.attack));
        if (m)
            frame(block ? 'blocked' : pa ? 'pa' : 'attack', block ? {slot:a.slot,pa} : a.slot);
        if (pa || D.damage >= t.defense) {
            move(D, t, 'retire');
            frame('retire');
            if (has(c, '9 18 89 T6'))
                queue.push([P, c, id(c)]);
            check();
        }
        delete c.hit;
        delete s.fight;
        delete s.supportKey;
    }
    try {
        for (const x of P.energy)
            if (keys.includes(x.key))
                x.rest = true;
        const card = P.hand.find(z => z.key === a.card);
        switch (a.kind) {
            case 'charge':
                for (const key of [a.partner, a.card])
                    move(P, P.hand.find(z => z.key === key), 'energy');
                s.phase = 'main';
                for (const m of mem(P))
                    if (has(m, '50 70'))
                        queue.push([P, m, id(m)]);
                break;
            case 'play':
                if (a.slot < 0)
                    move(P, card, 'entry');
                else
                    place(P, card, false, false, a.slot);
                break;
            case 'move':
                place(P, P.entry, true, false, a.slot);
                break;
            case 'set':
                move(P, card, 'rebirth');
                draw(P, 1, false);
                break;
            case 'skill': {
                s.lastSkillTurn = s.turn;
                const c = [].concat(P[a.zone]).find(z => z?.key === a.source);
                run(P, c, 'a' + id(c) + (id(c) === '57' && a.zone === 'waiting' ? 'w' : ''));
                break;
            }
            case 'battle':
                battle();
                break;
            case 'end':
                end();
                break;
            default: attack();
        }
        check();
        if (s.force) {
            delete s.force;
            battle();
        }
    }
    catch (err) {
        if (err !== pause && err !== finished)
            throw err;
    }
    refresh(s);
    s.version = g.version + 1;
    for (const key of Object.keys(g))
        delete g[key];
    Object.assign(g, s);
    emit?.('step');
}
