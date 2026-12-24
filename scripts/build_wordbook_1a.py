"""生成《沪教版牛津英语 一年级上册（新版）》词书数据。

依据 2026 年新版沪教版（五四制）一年级上册 10 个单元的核心词汇整理，
使用 CMUdict 生成美式音标；运行后写出 data/wordbook-1a.json 与 js/wordbook-1a.js。
"""
import json, re
from pathlib import Path
import cmudict

UNITS = [
("u1", "Unit 1 Greetings", [
("hello","你好"),("hi","嗨；你好"),("morning","早晨；上午"),("afternoon","下午"),("evening","晚上；傍晚"),
("fine","好的；健康的"),("thank","谢谢"),("goodbye","再见"),("good","好的"),("how","怎样；如何")]),
("u2", "Unit 2 New friends", [
("friend","朋友"),("meet","遇见；认识"),("welcome","欢迎"),("nice","友好的；美好的"),("new","新的"),
("name","名字"),("China","中国"),("Beijing","北京"),("Shanghai","上海"),("London","伦敦")]),
("u3", "Unit 3 My schoolbag", [
("schoolbag","书包"),("book","书"),("pencil","铅笔"),("ruler","直尺"),("eraser","橡皮"),
("pencil case","铅笔盒"),("pack","收拾；整理"),("use","使用"),("worry","担心"),("school","学校")]),
("u4", "Unit 4 My classroom", [
("classroom","教室"),("blackboard","黑板"),("desk","书桌"),("chair","椅子"),("door","门"),
("floor","地板"),("clean","打扫；干净的"),("on duty","值日"),("help","帮助"),("today","今天")]),
("u5", "Unit 5 Lovely faces", [
("face","脸"),("eye","眼睛"),("ear","耳朵"),("nose","鼻子"),("mouth","嘴巴"),("lovely","可爱的；惹人喜爱的"),
("big","大的"),("small","小的"),("cute","可爱的"),("funny","有趣的；滑稽的"),("see","看见"),("draw","画")]),
("u6", "Unit 6 My family", [
("family","家庭；家人"),("mum","妈妈"),("dad","爸爸"),("brother","哥哥；弟弟"),("sister","姐姐；妹妹"),
("me","我"),("love","爱；热爱"),("warm","温暖的"),("happy","幸福的；开心的"),("photo","照片")]),
("u7", "Unit 7 Animals in our lives", [
("animal","动物"),("horse","马"),("dog","狗"),("hen","母鸡"),("bee","蜜蜂"),("cat","猫"),
("helpful","有帮助的"),("give","给；提供"),("egg","鸡蛋"),("honey","蜂蜜"),("house","房子"),("ball","球"),
("soft","柔软的"),("cozy","舒适的")]),
("u8", "Unit 8 Have a go!", [
("bird","鸟"),("blackbird","乌鸫"),("hill","山丘；小山"),("wing","翅膀"),("fly","飞；飞翔"),
("away","离开；飞走"),("back","回来；回到原处"),("high","高的；高高地"),("try","尝试"),("ready","准备好的")]),
("u9", "Unit 9 Yes, I can!", [
("wash","洗"),("myself","我自己"),("tie","系"),("shoelaces","鞋带"),("bag","包"),
("spoon","勺子"),("lunch box","饭盒"),("can","能；会"),("say","说"),("take a photo","拍照")]),
("u10", "Unit 10 Fun numbers", [
("one","一"),("two","二"),("three","三"),("four","四"),("five","五"),("six","六"),
("flag","旗子"),("key","钥匙"),("whistle","哨子"),("skip","跳绳")]),
]

SENTENCES = {
"hello":"Hello, I am Lily.", "hi":"Hi, Tom! Nice to see you.", "morning":"Good morning, Miss Li.",
"afternoon":"Good afternoon, children.", "evening":"Good evening, Dad and Mum.", "fine":"I am fine, thank you.",
"thank":"Thank you for your help.", "goodbye":"Goodbye, Miss Li!", "good":"We are good friends.", "how":"How are you today?",
"friend":"This is my new friend, Minmin.", "meet":"Nice to meet you at school.", "welcome":"Welcome to our school!",
"nice":"It is nice to see you again.", "new":"I have a new schoolbag.", "name":"My name is Lily White.",
"China":"Welcome to China!", "Beijing":"Beijing is a big city in China.", "Shanghai":"My aunt lives in Shanghai.",
"London":"London is a famous city in the UK.", "schoolbag":"This is my blue schoolbag.",
"book":"I have a story book in my bag.", "pencil":"I use a pencil to write my name.", "ruler":"May I use your ruler, please?",
"eraser":"Here is an eraser for you.", "pencil case":"My pencil case is in my schoolbag.",
"pack":"I pack my schoolbag every evening.", "use":"Can I use your pencil, please?", "worry":"Don't worry, I can help you.",
"school":"We go to school from Monday to Friday.", "classroom":"Our classroom is clean and bright.",
"blackboard":"Let me clean the blackboard.", "desk":"Put your book on the desk.", "chair":"This chair is for you.",
"door":"Please close the door.", "floor":"Let me clean the floor.", "clean":"We clean our classroom every day.",
"on duty":"Who is on duty today?", "help":"Let me help you.", "today":"We are happy at school today.",
"face":"Draw a lovely face on the paper.", "eye":"The elephant has a big eye.", "ear":"An elephant has a big ear.",
"nose":"Look at the clown's red nose.", "mouth":"The baby has a small mouth.", "lovely":"What a lovely face!",
"big":"The robot has two big eyes.", "small":"She has a small nose and small ears.", "cute":"This cute face makes me happy.",
"funny":"I see a funny face in the book.", "see":"I can see a happy face.", "draw":"Let's draw a face with two eyes.",
"family":"This is my happy family.", "mum":"My mum is kind and nice.", "dad":"My dad loves reading books.",
"brother":"My brother plays football with me.", "sister":"My sister has a red dress.", "me":"This is me at the park.",
"love":"I love my family very much.", "warm":"My home is warm and happy.", "happy":"We are a happy family.",
"photo":"Look at this photo of my family.", "animal":"The dog is a helpful animal.", "horse":"A horse can run very fast.",
"dog":"The dog is my good friend.", "hen":"The hen gives us eggs.", "bee":"A bee can make honey.",
"cat":"The cat likes to sleep in the sun.", "helpful":"Dogs are helpful animals in our lives.",
"give":"Hens give us eggs every day.", "egg":"I have an egg for breakfast.", "honey":"Bees give us sweet honey.",
"house":"I have a cozy house for my cat.", "ball":"I have a ball for my dog.", "soft":"The cat is soft and round.",
"cozy":"The little house is warm and cozy.", "bird":"A little bird sits on the hill.",
"blackbird":"Two little blackbirds sit on the hill.", "hill":"The blackbird is on the green hill.",
"wing":"The bird can flap its wing.", "fly":"It is time to fly away.", "away":"Fly away, little bird.",
"back":"Come back, little blackbird.", "high":"The bird flies too high.", "try":"Let me try again!",
"ready":"Are you ready to fly?", "wash":"I can wash my hands by myself.", "myself":"I can do it by myself.",
"tie":"I can tie my shoelaces.", "shoelaces":"Look at my new shoelaces.", "bag":"Can you find my bag, please?",
"spoon":"I can wash my spoon after lunch.", "lunch box":"My lunch box is in my bag.", "can":"I can clean my desk.",
"say":"Can you say it again, please?", "take a photo":"Can you take a photo for us?", "one":"One is a pencil on the desk.",
"two":"Look! One and two, three and four.", "three":"I can count to three.", "four":"Four little ducks walk in a row.",
"five":"I can skip five times.", "six":"There are six flags on the wall.", "flag":"The red flag flies high.",
"key":"I can see a key on the floor.", "whistle":"The teacher has a yellow whistle.", "skip":"We can skip on the sports field.",
}

ARP = {'AA':'ɑː','AE':'æ','AH':'ʌ','AO':'ɔː','AW':'aʊ','AY':'aɪ','B':'b','CH':'tʃ','D':'d','DH':'ð','EH':'e','ER':'ər','EY':'eɪ','F':'f','G':'ɡ','HH':'h','IH':'ɪ','IY':'iː','JH':'dʒ','K':'k','L':'l','M':'m','N':'n','NG':'ŋ','OW':'oʊ','OY':'ɔɪ','P':'p','R':'r','S':'s','SH':'ʃ','T':'t','TH':'θ','UH':'ʊ','UW':'uː','V':'v','W':'w','Y':'j','Z':'z','ZH':'ʒ'}
D = cmudict.dict()

def clean_token(t):
    return re.sub(r"[^a-z'-]", '', t.lower().replace('’', "'"))

def word_ipa(w):
    if w.lower() == 'me': return 'miː'
    if w.lower() == 'schoolbag': return word_ipa('school') + word_ipa('bag')
    t = clean_token(w)
    if not t: return ''
    cand = D.get(t) or D.get(t.replace('-', '')) or D.get(t.replace(' ', ''))
    if not cand:
        print('WARN missing cmudict:', w)
        return t
    out = []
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
    if ' ' in word:
        return [p for p in word.split(' ') if p]
    if '-' in word:
        return [p for p in word.split('-') if p]
    if word.lower() in ('shoelaces',): return ['shoe','laces']
    if word.lower() in ('blackbird',): return ['black','bird']
    if word.lower() in ('schoolbag',): return ['school','bag']
    if word.lower() in ('classroom',): return ['class','room']
    if word.lower() in ('blackboard',): return ['black','board']
    if word.lower() in ('afternoon',): return ['af','ter','noon']
    if word.lower() in ('morning',): return ['morn','ing']
    if word.lower() in ('evening',): return ['eve','ning']
    if word.lower() in ('goodbye',): return ['good','bye']
    if word.lower() in ('hello',): return ['hel','lo']
    if word.lower() in ('pencil',): return ['pen','cil']
    if word.lower() in ('ruler',): return ['ru','ler']
    if word.lower() in ('eraser',): return ['e','ra','ser']
    if word.lower() in ('today',): return ['to','day']
    if word.lower() in ('lovely',): return ['love','ly']
    if word.lower() in ('family',): return ['fa','mi','ly']
    if word.lower() in ('brother',): return ['broth','er']
    if word.lower() in ('sister',): return ['sis','ter']
    if word.lower() in ('animal',): return ['a','ni','mal']
    if word.lower() in ('helpful',): return ['help','ful']
    if word.lower() in ('honey',): return ['hon','ey']
    if word.lower() in ('cozy',): return ['co','zy']
    if word.lower() in ('ready',): return ['rea','dy']
    if word.lower() in ('myself',): return ['my','self']
    if word.lower() in ('whistle',): return ['whis','tle']
    if word.lower() in ('little',): return ['lit','tle']
    if word.lower() in ('funny',): return ['fun','ny']
    if word.lower() in ('happy',): return ['hap','py']
    if word.lower() in ('baby',): return ['ba','by']
    w = word.lower()
    out = re.findall(r'[^aeiouy]*[aeiouy]+(?:[^aeiouy](?![aeiouy]))?', w)
    if not out: return [word]
    res = []; pos = 0
    for part in out:
        res.append(word[pos:pos+len(part)]); pos += len(part)
    if pos < len(word):
        res[-1] += word[pos:]
    return res

def rule_for(chunk):
    c = chunk.lower()
    if 'ee' in c: return 'ee → /iː/'
    if 'ea' in c: return 'ea → /iː/'
    if 'oo' in c: return 'oo → /uː/'
    if 'ay' in c: return 'ay → /eɪ/'
    if 'ai' in c: return 'ai → /eɪ/'
    if 'ow' in c: return 'ow → /oʊ/'
    if 'igh' in c: return 'igh → /aɪ/'
    if c.endswith('e') and len(c) > 2: return 'e 不发音'
    return '整体拼读'

book = {"bookId":"hujiao_oxford_1a_v1","title":"沪教版牛津英语 一年级上册（新版）","edition":"2026","units":[],"words":[]}
for ui, (uid, title, items) in enumerate(UNITS, 1):
    book['units'].append({"id": uid, "title": title, "order": ui})
    for wi, (word, meaning) in enumerate(items, 1):
        ipa = phrase_ipa(word)
        blocks = chunks(word)
        clean_word = re.sub(r"[^A-Za-z'-]", '', word)
        letters = list(clean_word.lower())
        sentence = SENTENCES[word]
        book['words'].append({
            "wordId": f"1a-{uid}-{wi:03d}",
            "word": word,
            "phoneticUS": f"/{ipa}/",
            "meaningZh": meaning,
            "phonicsBlocks": [{"text": b, "rule": rule_for(b)} for b in blocks],
            "syllableBlocks": blocks,
            "letters": letters,
            "exampleSentence": sentence,
            "unitId": uid,
            "order": (ui - 1) * 100 + wi,
            "index": len(book['words'])
        })

root = Path(__file__).resolve().parents[1]
(root / 'js' / 'wordbook-1a.js').write_text(
    '// 自动生成：沪教版牛津英语 一年级上册（新版）词书\nexport const WORDBOOK_1A = ' + json.dumps(book, ensure_ascii=False, indent=2) + ';\n',
    encoding='utf-8')
(root / 'data' / 'wordbook-1a.json').write_text(json.dumps(book, ensure_ascii=False, indent=2), encoding='utf-8')
print('units', len(book['units']), 'words', len(book['words']))
print(book['words'][0])