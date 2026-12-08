export const TOPIC_CLUSTERS = [
  { id: 0, name: '甄嬛传名场面', tag: '影视', emotion: '讥讽', sources: [0], templates: ['臣妾做不到啊', '这福气给你要不要', '翠果打烂她的嘴', '粉色娇嫩你如今几岁'], prompts: ['皇上，臣妾真的做不到啊，您就饶了臣妾这一回吧。', '这福气给你要不要啊，我可真是消受不起这份恩宠。', '翠果，给我打烂她的嘴，看她以后还敢不敢胡说八道。'] },
  { id: 1, name: '亮剑名场面', tag: '影视', emotion: '激昂', sources: [1], templates: ['二营长你的意大利炮呢', '狭路相逢勇者胜', '老子打的就是精锐', '骑兵连进攻'], prompts: ['二营长！你他娘的意大利炮呢？给我拉上来开炮！', '什么他娘的精锐，老子打的就是精锐，全团给我顶上去！', '独立团的弟兄们，狭路相逢勇者胜，这一仗必须打出咱们的气势！'] },
  { id: 2, name: '纪录片沉稳旁白', tag: '旁白', emotion: '庄重', sources: [6, 7, 8, 9], templates: ['又到了交配的季节', '横断山脉的晨雾散去', '匠人凝视着手中的木料', '历经千年的风沙侵蚀'], prompts: ['清晨六点，横断山脉的薄雾缓缓散去，第一缕阳光照亮了古老的村落。', '高端的食材，往往只需要采用最朴素的烹饪方式，静待时间的转化。'] },
  { id: 3, name: '东北方言热梗', tag: '方言', emotion: '豪爽', sources: [14], templates: ['老铁这波没毛病', '整点儿烧烤配啤酒', '咱俩谁跟谁啊', '瞅你那损出'], prompts: ['老铁这波操作真没毛病，双击六六六走起来就完了。', '咱俩谁跟谁啊，这点小事儿还能让你自己扛着不成。'] },
  { id: 4, name: '译制片经典腔', tag: '译制', emotion: '戏剧', sources: [18], templates: ['哦我的老伙计', '上帝啊你在开玩笑吗', '瞧瞧你干的好事', '亲爱的这太疯狂了'], prompts: ['哦，我的老伙计，我发誓这是我今年听过最荒唐的主意。', '瞧瞧你干的好事，现在整个街区的警察都在找我们！'] },
  { id: 5, name: '二次元傲娇元气', tag: '二次元', emotion: '傲娇', sources: [19], templates: ['才不是特意为你做的', '笨蛋快看这边啦', '前辈今天也要加油哦'], prompts: ['哼，我才不是特意为你做的便当呢，只是顺手多做了一份而已！', '前辈，今天也要元气满满地加油哦，我会一直为你应援的！'] },
  { id: 6, name: '港片江湖语录', tag: '港片', emotion: '冷峻', sources: [5, 4], templates: ['出来混迟早要还的', '三年之后又三年', '我是警察对不起'], prompts: ['出来混，迟早是要还的，今天这笔账咱们当面算清楚。', '明明说好是三年，三年之后又三年，都快十年了老大！'] },
  { id: 7, name: '播客深度干声', tag: '播客', emotion: '平静', sources: [16, 11], templates: ['欢迎回到本期节目', '这里有个反直觉的现象', '我们先拆解底层逻辑'], prompts: ['大家好，欢迎回到本期播客，今天我们来聊聊这个很有意思的话题。', '如果我们把表象剥开，看它最底层的激励机制，事情就会变得非常清晰。'] },
  { id: 8, name: '科技评测口播', tag: '科技', emotion: '客观', sources: [10], templates: ['实测帧率稳成一条直线', '先说结论值不值得买', '散热模组做了重新堆叠'], prompts: ['废话不多说，先给结论：如果你是重度生产力用户，这代非常值得升级。', '经过半小时高负载烤机实测，核心帧率几乎稳成了一条直线。'] },
  { id: 9, name: '职场阴阳怪气', tag: '职场', emotion: '讽刺', sources: [13, 11], templates: ['赋能抓手闭环对齐', '辛苦周末拉齐一下', '颗粒度还要再细化'], prompts: ['不好意思周末打扰，这个方案周一早会要用，辛苦拉齐一下颗粒度。', '我真不是催你，就是随便问问，咱们这个排期大概什么时候能交付？'] },
  { id: 10, name: '川渝暴躁老哥', tag: '方言', emotion: '暴躁', sources: [15], templates: ['你娃莫挨老子', '搞快点嘛磨蹭啥子', '巴适得板安逸惨了'], prompts: ['搞快点嘛，都几点钟了还在那儿慢慢腾腾地化妆，车都要跑了！', '这家老巷子里的火锅简直巴适得板，毛肚七上八下安逸惨了！'] },
  { id: 11, name: '美食探店解说', tag: '美食', emotion: '愉悦', sources: [6, 12], templates: ['一口下去直接爆汁', '这锅气隔着屏幕都香', '老板来份微辣多放葱'], prompts: ['哇，这一口咬下去外酥里嫩直接爆汁，满嘴都是浓郁的炭火香气！', '汤底熬得奶白浓稠，撒上一大把翠绿的葱花和香菜，绝了！'] },
  { id: 12, name: '霸总短剧台词', tag: '短剧', emotion: '霸道', sources: [3, 0], templates: ['女人你在玩火', '天凉了让王氏破产吧', '三分钟我要她全部资料'], prompts: ['女人，你成功引起了我的注意，但你最好记住，不要轻易玩火。', '管家，给你三分钟时间，我要知道关于这个女孩的全部资料。'] },
  { id: 13, name: '深夜情感电台', tag: '电台', emotion: '温柔', sources: [17], templates: ['晚安陌生人', '你今天过得还好吗', '别太为难自己了'], prompts: ['嗨，此刻还没睡的你，今天过得还好吗？欢迎来到深夜声音角落。', '晚安，屏幕前的陌生人，愿你明天醒来时，阳光刚好落在枕边。'] },
  { id: 14, name: '武侠江湖侠客', tag: '武侠', emotion: '洒脱', sources: [2, 4], templates: ['青山不改绿水长流', '阁下好俊的身手', '这壶烈酒敬江湖'], prompts: ['青山不改，绿水长流，今日一别，咱们来日江湖再见！', '好俊的轻功身法，不知阁下师承何门何派，可否赐教一二？'] },
  { id: 15, name: '金融财经快评', tag: '财经', emotion: '理性', sources: [13, 16], templates: ['核心逻辑在于流动性', '注意仓位与回撤控制', '长期看估值回归'], prompts: ['从宏观视角看，这一轮资产重估的核心驱动力依然在于流动性边际改善。', '在波动率放大的窗口期，严格控制仓位和最大回撤比追逐弹性更重要。'] }
];

export const SOURCE_ENTITIES = [
  { id: 0, name: '《甄嬛传》', category: '影视剧', ipMode: '试水公域', unbound: true },
  { id: 1, name: '《亮剑》', category: '影视剧', ipMode: '试水公域', unbound: true },
  { id: 2, name: '《武林外传》', category: '影视剧', ipMode: '试水公域', unbound: true },
  { id: 3, name: '《狂飙》', category: '影视剧', ipMode: '试水公域', unbound: true },
  { id: 4, name: '《让子弹飞》', category: '影视剧', ipMode: '试水公域', unbound: true },
  { id: 5, name: '《无间道》', category: '影视剧', ipMode: '试水公域', unbound: true },
  { id: 6, name: '《舌尖上的中国》', category: '纪录片', ipMode: '试水公域', unbound: true },
  { id: 7, name: '《河西走廊》', category: '纪录片', ipMode: '试水公域', unbound: true },
  { id: 8, name: '《航拍中国》', category: '纪录片', ipMode: '试水公域', unbound: true },
  { id: 9, name: '《动物世界》旁白', category: '纪录片', ipMode: '试水公域', unbound: true },
  { id: 10, name: '@影视飓风·旁白风', category: '自媒体博主', ipMode: '博主声源', unbound: false },
  { id: 11, name: '@罗翔说刑法·普法风', category: '自媒体博主', ipMode: '博主声源', unbound: false },
  { id: 12, name: '@美食作家王刚·解说风', category: '自媒体博主', ipMode: '博主声源', unbound: false },
  { id: 13, name: '@半佛仙人·快评风', category: '自媒体博主', ipMode: '博主声源', unbound: false },
  { id: 14, name: '@东北雨姐·方言梗', category: '自媒体博主', ipMode: '博主声源', unbound: false },
  { id: 15, name: '@川渝老哥·日常切片', category: '自媒体博主', ipMode: '博主声源', unbound: false },
  { id: 16, name: '@小宇宙·商业播客', category: '播客/电台', ipMode: '试水公域', unbound: true },
  { id: 17, name: '@深夜声音电台', category: '播客/电台', ipMode: '试水公域', unbound: true },
  { id: 18, name: '@上译经典译制片', category: '译制/二次元', ipMode: '试水公域', unbound: true },
  { id: 19, name: '@二次元配音社', category: '译制/二次元', ipMode: '博主声源', unbound: false }
];

export const VOICE_CLUSTERS = [
  { id: 0, name: '磁性青叔音', pitch: 135, f1: 420, f2: 1180 },
  { id: 1, name: '清冷御姐音', pitch: 215, f1: 520, f2: 1650 },
  { id: 2, name: '元气少女音', pitch: 285, f1: 680, f2: 2150 },
  { id: 3, name: '清澈少年音', pitch: 195, f1: 560, f2: 1750 },
  { id: 4, name: '低沉烟嗓叔', pitch: 108, f1: 370, f2: 980 },
  { id: 5, name: '译制男中音', pitch: 128, f1: 440, f2: 1120 },
  { id: 6, name: '标准播音男', pitch: 142, f1: 460, f2: 1260 },
  { id: 7, name: '知性播音女', pitch: 228, f1: 550, f2: 1720 },
  { id: 8, name: '豪爽东北腔', pitch: 168, f1: 510, f2: 1420 },
  { id: 9, name: '暴躁川渝哥', pitch: 176, f1: 530, f2: 1480 },
  { id: 10, name: '港味茶楼叔', pitch: 148, f1: 480, f2: 1340 },
  { id: 11, name: '软糯台湾妹', pitch: 268, f1: 640, f2: 2040 },
  { id: 12, name: '电台低音炮', pitch: 98, f1: 350, f2: 920 },
  { id: 13, name: '沙哑老江湖', pitch: 116, f1: 390, f2: 1050 },
  { id: 14, name: '娇俏萝莉音', pitch: 315, f1: 740, f2: 2350 },
  { id: 15, name: '干练新闻女', pitch: 240, f1: 580, f2: 1840 }
];

export const PLATFORMS = ['B站', '抖音', '小红书', '小宇宙', '微博', '喜马拉雅'];
export const LICENSE_TIERS = ['CC0', 'CC-BY', 'CC-BY-SA', 'RESEARCH', 'FAIR-USE'];
export const SUFFIXES = ['原声', '干声', '高能', '切片', '名台词', '无BGM', '去噪', '口播'];
