import json, re, cmudict
from pathlib import Path

UNITS = [
("u1", "Unit 1 What do we do at the weekend?", [
("go jogging","去慢跑"),("go fishing","去钓鱼"),("do chores","做家务"),("watch TV","看电视"),
("play with friends","和朋友一起玩"),("have a picnic","野餐"),("warm up","热身"),("more than","超过；比……更"),
("busy","忙碌的"),("weekend","周末"),("plan","计划"),("early","早的"),("catch","抓住"),("any","任何"),
("robot","机器人"),("sock","袜子"),("sweep","打扫；清扫")]),
("u2", "Unit 2 How do we stay healthy?", [
("do exercise","做运动"),("eat healthy food","吃健康的食物"),("drink a lot of water","多喝水"),
("get enough sleep","保证充足的睡眠"),("a glass of","一杯"),("Me too.","我也是"),("strong","强壮的"),
("poster","海报"),("about","关于"),("habit","习惯"),("junk food","垃圾食品"),("must","必须"),
("less","更少的"),("hard","难的"),("try","尝试"),("lie","躺"),("ill","生病的")]),
("u3", "Unit 3 What do you know about different countries?", [
("fish and chips","炸鱼薯条"),("on foot","步行"),("north","北方"),("south","南方"),("east","东方"),
("west","西方"),("capital","首都"),("museum","博物馆"),("palace","王宫；宫殿"),("tourist","游客"),
("visit","参观；拜访"),("northwest","西北"),("across","穿过"),("popular","流行的；受欢迎的"),("wine","葡萄酒")]),
("u4", "Unit 4 What's interesting about holidays?", [
("high-speed train","高铁"),("cave house","窑洞"),("deep-fried cake","油炸糕"),("It sounds great.","听起来很棒"),
("I can't wait to go!","我等不及要去了"),("mountain","山"),("cave","洞穴"),("waterfall","瀑布"),
("hotel","酒店"),("holiday","假期；假日"),("will","将；将要"),("soon","很快；马上"),
("shall","（表示将来的可能性）将"),("explore","探索"),("pagoda","塔"),("stay","待；暂住"),
("famous","著名的"),("wonderful","令人惊奇的；令人赞叹的"),("view","景色；风景")]),
("u5", "Unit 5 What are living things?", [
("get sunlight","获取阳光"),("get food and water","获取食物和水"),("by themselves","独自地"),
("by itself","独自地"),("look around","环顾"),("grow","生长"),("change","变化"),("move","移动"),
("living","有生命的"),("non-living","无生命的"),("thing","东西"),("air","空气"),("important","重要的")]),
("u6", "Unit 6 Why should we take care of the Earth?", [
("natural resources","自然资源"),("turn off","关掉"),("smoke","烟"),("dirty","脏的"),("rubbish","垃圾"),
("recycle","回收利用"),("reduce","减少"),("call","把……叫做"),("wood","木材"),("land","土地"),
("why","为什么"),("clean","干净的"),("hurt","伤害"),("factory","工厂"),("near","在……附近"),("those","那些")]),
("u7", "Unit 7 How do we celebrate festivals?", [
("visit relatives","拜访亲戚；探亲"),("eat mooncakes","吃月饼"),("have a dragon boat race","进行龙舟比赛"),
("watch lanterns","赏花灯"),("next month","下个月"),("make jiaozi","包饺子"),("watch a lion dance","观看舞狮表演"),
("have a big meal","吃大餐"),("put up","搭建；张贴；挂起"),("aunt","阿姨；姑母；姨母；伯母；舅母；婶母"),
("uncle","舅父；叔父；伯父；姑父；姨父"),("together","一起"),("celebrate","庆祝"),("main","主要的"),
("eve","前夕"),("stocking","长筒袜")]),
("u8", "Unit 8 How does music make us feel?", [
("all over the world","世界各地"),("fast","快的"),("slow","慢的"),("excited","兴奋的"),("unhappy","不开心的"),
("feel","觉得；感到"),("feeling","感情；情绪"),("relaxed","放松的"),("person","人"),
("imagination","想象；想象力"),("imagine","想象")]),
]

ARP = {'AA':'ɑː','AE':'æ','AH':'ʌ','AO':'ɔː','AW':'aʊ','AY':'aɪ','B':'b','CH':'tʃ','D':'d','DH':'ð','EH':'e','ER':'ər','EY':'eɪ','F':'f','G':'ɡ','HH':'h','IH':'ɪ','IY':'iː','JH':'dʒ','K':'k','L':'l','M':'m','N':'n','NG':'ŋ','OW':'oʊ','OY':'ɔɪ','P':'p','R':'r','S':'s','SH':'ʃ','T':'t','TH':'θ','UH':'ʊ','UW':'uː','V':'v','W':'w','Y':'j','Z':'z','ZH':'ʒ'}
D = cmudict.dict()

def clean_token(t):
    return re.sub(r"[^a-z'-]", '', t.lower().replace('’', "'"))

def word_ipa(w):
    if w.lower() == 'me': return 'miː'
    if w.lower() == 'a': return 'ə'
    t = clean_token(w)
    if not t: return ''
    cand = D.get(t) or D.get(t.replace('-', '')) or D.get(t.split('-')[0])
    if not cand: return t
    out=[]
    for ph in cand[0]:
        stress = ph[-1] if ph[-1].isdigit() else ''
        base = ph[:-1] if stress else ph
        ipa = ARP.get(base, base.lower())
        if base == 'AH' and stress == '0': ipa = 'ə'
        if stress == '1': ipa = 'ˈ' + ipa
        elif stress == '2': ipa = 'ˌ' + ipa
        out.append(ipa)
    return ''.join(out)

def phrase_ipa(text):
    return ' '.join(word_ipa(t) for t in text.split())

def chunks(word):
    if word.lower() == 'holiday': return ['ho','li','day']
    if ' ' in word or '-' in word:
        parts=[]
        for piece in re.split(r'([\s-])', word):
            if piece.strip() == '' or piece in ' -': continue
            parts.extend(chunks(piece))
        return parts
    w = word.lower()
    out = re.findall(r'[^aeiouy]*[aeiouy]+(?:[^aeiouy](?![aeiouy]))?', w)
    if not out: return [word]
    # keep original casing
    res=[]; pos=0
    for part in out:
        res.append(word[pos:pos+len(part)]); pos += len(part)
    if pos < len(word):
        res[-1] += word[pos:]
    return res

def rule_for(chunk):
    c = chunk.lower()
    if c == 'ho': return 'o → /ɑː/'
    if c == 'li': return 'i 弱读 → /ə/'
    if c == 'day': return 'ay → /eɪ/'
    if 'ee' in c: return 'ee → /iː/'
    if 'ea' in c: return 'ea → /iː/'
    if 'oo' in c: return 'oo → /uː/'
    if 'ay' in c: return 'ay → /eɪ/'
    if 'ai' in c: return 'ai → /eɪ/'
    if 'ow' in c: return 'ow → /oʊ/'
    if 'igh' in c: return 'igh → /aɪ/'
    if c.endswith('e') and len(c) > 2: return 'e 不发音'
    return '整体拼读'

SENTENCES = {'go jogging': 'I go jogging in the park every Saturday morning.', 'go fishing': 'My father and I go fishing by the river on Sundays.', 'do chores': 'I do chores at home after dinner every day.', 'watch TV': 'We watch TV for half an hour after supper.', 'play with friends': 'I like to play with friends in the playground.', 'have a picnic': 'We will have a picnic by the lake this Sunday.', 'warm up': 'Please warm up for five minutes before you run.', 'more than': 'There are more than thirty students in our class.', 'busy': 'My mother is very busy on Monday mornings.', 'weekend': 'We often visit our grandparents at the weekend.', 'plan': 'We made a plan for our summer trip yesterday.', 'early': 'I get up early every morning to read English.', 'catch': 'The cat can catch the ball with its paws.', 'any': 'Do you have any questions about the story?', 'robot': 'This robot can clean the floor for us.', 'sock': 'I cannot find my other blue sock anywhere.', 'sweep': 'We sweep the classroom floor after school.', 'do exercise': 'We do exercise for twenty minutes every morning.', 'eat healthy food': 'I want to eat healthy food like fruit and vegetables.', 'drink a lot of water': 'You should drink a lot of water when it is hot.', 'get enough sleep': 'Students need to get enough sleep every night.', 'a glass of': 'My mother drinks a glass of milk before bed.', 'Me too.': 'I like apples very much. Me too.', 'strong': 'My uncle is strong because he works out every day.', 'poster': 'We put a poster about healthy habits on the wall.', 'about': 'This book is about animals in the sea.', 'habit': 'Reading before bed is a good habit.', 'junk food': 'We should eat less junk food to stay healthy.', 'must': 'You must finish your homework before you play.', 'less': 'Try to spend less time on computer games.', 'hard': 'This maths problem is hard, but I can try.', 'try': 'You should try your best in the running race.', 'lie': 'The dog likes to lie on the grass in the sun.', 'ill': 'My little brother is ill, so he stays at home today.', 'fish and chips': 'We had fish and chips for lunch in London.', 'on foot': 'My school is near, so I go to school on foot.', 'north': 'The museum is in the north of our city.', 'south': 'Many birds fly to the south in winter.', 'east': 'The sun rises in the east every morning.', 'west': 'The sun goes down in the west in the evening.', 'capital': 'Beijing is the capital of China.', 'museum': 'We visited a science museum last Sunday.', 'palace': 'The old palace has many beautiful gardens.', 'tourist': 'Every tourist wants to take a photo by the lake.', 'visit': 'We plan to visit the Science Museum this Saturday.', 'northwest': 'The village lies in the northwest of the country.', 'across': 'The children walk across the road at the zebra crossing.', 'popular': 'Table tennis is very popular in our school.', 'wine': 'This bottle of wine is a present for my grandpa.', 'high-speed train': 'We went to Beijing by high-speed train last summer.', 'cave house': 'My grandparents once lived in a warm cave house.', 'deep-fried cake': 'The deep-fried cake is sweet and crispy.', 'It sounds great.': 'We can go to the beach this weekend. It sounds great.', "I can't wait to go!": "We will visit the waterfall tomorrow. I can't wait to go!", 'mountain': 'We climbed the mountain and saw the whole city.', 'cave': 'The cave is cool and dark inside.', 'waterfall': 'The waterfall falls down from the high rocks.', 'hotel': 'We stayed in a small hotel near the beach.', 'holiday': 'We have a long holiday in July and August.', 'will': 'I will visit my aunt in Shanghai next week.', 'soon': 'Dinner will be ready soon, so wash your hands.', 'shall': 'Shall we go to the park after school?', 'explore': "Let's explore the old town on foot tomorrow.", 'pagoda': 'There is an old pagoda on the top of the hill.', 'stay': 'We plan to stay in a farmhouse for two nights.', 'famous': 'Zhangjiajie is famous for its beautiful mountains.', 'wonderful': 'We had a wonderful time at the seaside holiday.', 'view': 'The view from the hotel window is amazing.', 'get sunlight': 'Plants need leaves to get sunlight.', 'get food and water': 'Living things get food and water to live and grow.', 'by themselves': 'Little birds can fly by themselves after a few weeks.', 'by itself': 'The door opened by itself in the wind.', 'look around': 'Look around and tell me what you can see.', 'grow': 'Tomatoes grow well in warm and sunny weather.', 'change': 'The weather can change quickly in spring.', 'move': 'Turtles move slowly on land but swim fast in water.', 'living': 'Fish, birds and trees are all living things.', 'non-living': 'A rock is a non-living thing.', 'thing': 'A pencil is a small thing that we use every day.', 'air': 'We need clean air to breathe every day.', 'important': 'Water is very important for all living things.', 'natural resources': 'Coal and water are important natural resources.', 'turn off': 'Please turn off the lights when you leave the room.', 'smoke': 'The smoke from the factory makes the sky grey.', 'dirty': 'His hands are dirty after playing in the mud.', 'rubbish': 'We should put the rubbish into the right bin.', 'recycle': 'We can recycle old paper and plastic bottles.', 'reduce': 'We should reduce the use of plastic bags.', 'call': 'People call the panda a national treasure of China.', 'wood': 'This table is made of wood.', 'land': 'Clean water and rich land help plants grow.', 'why': 'Why do we need to protect the Earth?', 'clean': 'The river is clean and many fish live in it.', 'hurt': 'Air pollution can hurt our lungs and hearts.', 'factory': 'The new factory gives many people jobs.', 'near': 'There is a small shop near our school.', 'those': 'Those birds are flying over the lake.', 'visit relatives': 'We visit relatives and eat mooncakes during the Spring Festival.', 'eat mooncakes': 'We eat mooncakes and watch the full moon at Mid-Autumn Festival.', 'have a dragon boat race': 'People have a dragon boat race on the river at the Dragon Boat Festival.', 'watch lanterns': 'Many families watch lanterns in the park at night.', 'next month': 'We will have a sports meet next month.', 'make jiaozi': "All the family make jiaozi together on New Year's Eve.", 'watch a lion dance': 'The children are excited to watch a lion dance in the street.', 'have a big meal': 'We have a big meal together on Spring Festival Eve.', 'put up': 'We put up red lanterns before the festival.', 'aunt': 'My aunt gave me a beautiful red scarf.', 'uncle': 'My uncle tells funny stories at family dinners.', 'together': 'We sing songs and dance together at the party.', 'celebrate': 'People celebrate the Mid-Autumn Festival with mooncakes.', 'main': 'Dragon Boat Festival is one of the main festivals in China.', 'eve': "We stay up late on New Year's Eve.", 'stocking': 'The child put a small gift in the stocking.', 'all over the world': 'People all over the world love listening to music.', 'fast': 'The train runs fast between the two cities.', 'slow': 'The music is slow and makes me feel calm.', 'excited': 'I feel excited when I hear my favourite song.', 'unhappy': 'She was unhappy because her pet dog was ill.', 'feel': 'Soft music makes me feel warm and safe.', 'feeling': "The happy song shows the singer's good feeling.", 'relaxed': 'Listening to light music helps me feel relaxed.', 'person': 'My grandpa is a kind person who loves music.', 'imagination': 'The story of the little prince is full of imagination.', 'imagine': 'Close your eyes and imagine a quiet forest.'}

book = {"bookId":"hujiao_oxford_5a_v1","title":"沪教版牛津英语 五年级上册（新版）","edition":"2026","units":[],"words":[]}
for ui,(uid,title,items) in enumerate(UNITS,1):
    book['units'].append({"id":uid,"title":title,"order":ui})
    for wi,(word,meaning) in enumerate(items,1):
        ipa = phrase_ipa(word)
        blocks = chunks(word)
        clean_word = re.sub(r"[^A-Za-z'-]", '', word)
        letters = list(clean_word.lower())
        if word == 'holiday':
            ipa = 'ˈhɑːlədeɪ'
        sentence = SENTENCES.get(word, f'We learn the word “{word}” in class.')
        book['words'].append({
            "wordId": f"5a-{uid}-{wi:03d}",
            "word": word,
            "phoneticUS": f"/{ipa}/",
            "meaningZh": meaning,
            "phonicsBlocks": [{"text": b, "rule": rule_for(b)} for b in blocks],
            "syllableBlocks": blocks,
            "letters": letters,
            "exampleSentence": sentence,
            "unitId": uid,
            "order": (ui-1)*100 + wi,
            "index": len(book['words'])
        })
out = Path('js/wordbook.js')
out.write_text('// 自动生成：沪教版牛津英语 五年级上册（新版）词书\nexport const WORDBOOK = ' + json.dumps(book, ensure_ascii=False, indent=2) + ';\n', encoding='utf-8')
Path('data/wordbook.json').write_text(json.dumps(book, ensure_ascii=False, indent=2), encoding='utf-8')
print('units', len(book['units']), 'words', len(book['words']))
print(book['words'][0])
