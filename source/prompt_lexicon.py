"""Offline NovelAI prompt vocabulary and a small, read-only library index."""
from collections import Counter
import json
import re

from artist_styles import KEY as ARTIST_STYLES
from prompt_bundle import BUNDLES_KEY
from send_filter import _leaves


# Keep aliases together so a Chinese substring search also finds colloquial terms.
_GROUPS = {
    '画质': (
        ('masterpiece', '杰作'), ('best quality', '最佳质量 / 最高画质'),
        ('amazing quality', '惊艳画质'), ('great quality', '优秀画质'),
        ('high quality', '高质量'), ('very aesthetic', '极具美感'),
        ('aesthetic', '美感'), ('absurdres', '超高分辨率'),
        ('highres', '高分辨率'), ('incredibly absurdres', '极高分辨率'),
        ('incredibly detailed', '极致细节'), ('highly detailed', '高细节'),
        ('intricate details', '精细纹理'), ('sharp focus', '清晰对焦'),
        ('detailed background', '精致背景'), ('detailed eyes', '精致眼睛'),
        ('detailed face', '精致面部'), ('beautiful color', '优美色彩'),
        ('newest', '最新'), ('recent', '近期'), ('original', '原创'),
        ('official art', '官方绘图'), ('game cg', '游戏插画'),
        ('illustration', '插画'), ('wallpaper', '壁纸'),
    ),
    '主体': (
        ('1girl', '单女孩 / 一名女性'), ('2girls', '两名女性 / 双女孩'),
        ('3girls', '三名女性'), ('4girls', '四名女性'), ('5girls', '五名女性'),
        ('6+girls', '六名及以上女性'), ('multiple girls', '多名女性'),
        ('1boy', '单男孩 / 一名男性'), ('2boys', '两名男性'),
        ('3boys', '三名男性'), ('multiple boys', '多名男性'),
        ('solo', '单人'), ('solo focus', '单人焦点'), ('male focus', '男性焦点'),
        ('female focus', '女性焦点'), ('no humans', '无人 / 无人类'),
        ('group', '群像'), ('crowd', '人群'), ('couple', '情侣'),
        ('family', '家人'), ('siblings', '兄弟姐妹'), ('twins', '双胞胎'),
        ('elf', '精灵'), ('fairy', '仙子'), ('witch', '魔女 / 女巫'),
        ('knight', '骑士'), ('princess', '公主'), ('angel', '天使'),
        ('robot', '机器人'), ('android', '仿生人'), ('mecha', '机甲'),
        ('cat', '猫'), ('dog', '狗'), ('rabbit', '兔子'), ('fox', '狐狸'),
        ('bird', '鸟'), ('fish', '鱼'), ('dragon', '龙'), ('butterfly', '蝴蝶'),
    ),
    '镜头': (
        ('from above', '俯视 / 俯拍'), ('from below', '仰视 / 仰拍'),
        ('from behind', '背面 / 从背后看'), ('from side', '侧面 / 侧视'),
        ('straight-on', '正面平视'), ('profile', '侧脸 / 正侧面'),
        ('three-quarter view', '四分之三视角'), ('over the shoulder', '过肩视角'),
        ('back view', '背影视角'), ('upside-down', '倒置视角'),
        ('pov', '第一人称视角'), ('selfie', '自拍'), ('mirror selfie', '镜子自拍'),
        ('fisheye', '鱼眼镜头'), ('wide-angle', '广角镜头'),
        ('dutch angle', '倾斜镜头 / 荷兰角'), ('aerial view', '鸟瞰'),
        ('isometric', '等距视角'), ('perspective', '透视'),
        ('foreshortening', '近大远小 / 透视缩短'), ('vanishing point', '消失点'),
        ('depth of field', '景深'), ('bokeh', '虚化光斑 / 散景'),
        ('blurry background', '背景虚化'), ('blurry foreground', '前景虚化'),
        ('motion blur', '动态模糊'), ('lens flare', '镜头光晕'),
        ('chromatic aberration', '色差 / 镜头色散'), ('vignette', '暗角'),
    ),
    '构图': (
        ('portrait', '肖像 / 头像'), ('close-up', '特写'),
        ('extreme close-up', '大特写'), ('face focus', '面部特写'),
        ('eye focus', '眼部特写'), ('hand focus', '手部特写'),
        ('upper body', '上半身 / 半身像'), ('lower body', '下半身'),
        ('full body', '全身像'), ('cowboy shot', '大腿以上 / 牛仔镜头'),
        ('medium shot', '中景'), ('wide shot', '远景'), ('very wide shot', '大远景'),
        ('scenery', '风景'), ('landscape', '风光 / 横幅'),
        ('centered', '居中构图'), ('symmetrical', '对称构图'),
        ('asymmetrical', '非对称构图'), ('rule of thirds', '三分构图'),
        ('diagonal composition', '对角线构图'), ('dynamic angle', '动态视角'),
        ('dynamic pose', '动态姿势'), ('negative space', '留白'),
        ('letterboxed', '电影黑边'), ('border', '边框'), ('out of frame', '画外'),
        ('multiple views', '多视图'), ('character sheet', '角色设定图'),
        ('reference sheet', '参考设定图'), ('expression chart', '表情设定表'),
        ('split screen', '分屏'), ('comic', '漫画分格'), ('4koma', '四格漫画'),
        ('cover', '封面'), ('poster', '海报'), ('panorama', '全景图'),
    ),
    '光影': (
        ('backlighting', '逆光 / 背光'), ('rim lighting', '轮廓光'),
        ('side lighting', '侧光'), ('soft lighting', '柔光'),
        ('dramatic lighting', '戏剧性光影'), ('cinematic lighting', '电影光效'),
        ('volumetric lighting', '体积光'), ('ambient lighting', '环境光'),
        ('natural lighting', '自然光'), ('sunlight', '阳光'), ('sunbeam', '太阳光束'),
        ('light rays', '光线 / 光束'), ('god rays', '丁达尔光束 / 耶稣光'),
        ('dappled sunlight', '斑驳日光'), ('sunlight through trees', '树隙阳光'),
        ('moonlight', '月光'), ('starlight', '星光'), ('candlelight', '烛光'),
        ('firelight', '火光'), ('neon lights', '霓虹灯光'), ('spotlight', '聚光灯'),
        ('glowing', '发光'), ('glow', '辉光'), ('bloom', '泛光'),
        ('sparkles', '闪光点'), ('light particles', '光粒子'),
        ('reflection', '倒影 / 反射'), ('reflected light', '反射光'),
        ('caustics', '水面焦散光斑'), ('shadow', '阴影'), ('cast shadow', '投影'),
        ('long shadow', '长影'), ('silhouette', '剪影'), ('high contrast', '高对比度'),
        ('low contrast', '低对比度'), ('dark', '昏暗'), ('bright', '明亮'),
        ('golden hour', '黄金时刻'), ('blue hour', '蓝调时刻'),
        ('dreamy', '梦幻'), ('ethereal', '空灵'), ('peaceful', '宁静'),
        ('cozy', '温馨'), ('melancholic', '忧郁氛围'), ('mysterious', '神秘'),
    ),
    '表情': (
        ('smile', '微笑'), ('light smile', '浅笑'), ('gentle smile', '温柔微笑'),
        ('grin', '露齿笑'), ('wide smile', '灿烂笑容'), ('laughing', '大笑'),
        ('smirk', '得意笑'), ('evil smile', '邪笑'), ('nervous smile', '紧张微笑'),
        ('sad smile', '苦笑'), ('happy', '开心'), ('excited', '兴奋'),
        ('blush', '脸红 / 腮红'), ('embarrassed', '害羞 / 尴尬'),
        ('shy', '羞涩'), ('surprised', '惊讶'), ('shocked', '震惊'),
        ('confused', '困惑'), ('worried', '担忧'), ('nervous', '紧张'),
        ('scared', '害怕'), ('sad', '悲伤'), ('crying', '哭泣'), ('tears', '眼泪'),
        ('tearing up', '泪眼汪汪'), ('angry', '生气'), ('annoyed', '恼怒'),
        ('frown', '皱眉'), ('pout', '嘟嘴'), ('puffy cheeks', '鼓脸颊'),
        ('serious', '严肃'), ('determined', '坚定'), ('expressionless', '面无表情'),
        ('bored', '无聊'), ('sleepy', '困倦'), ('yawning', '打哈欠'),
        ('open mouth', '张嘴'), ('closed mouth', '闭嘴'), ('parted lips', '嘴唇微张'),
        ('teeth', '牙齿'), ('fang', '虎牙'), ('tongue out', '吐舌头'),
        ('sweatdrop', '汗滴'), ('raised eyebrow', '挑眉'), ('furrowed brow', '眉头紧锁'),
    ),
    '眼神': (
        ('looking at viewer', '看向观众 / 直视镜头'), ('looking away', '移开视线'),
        ('looking to the side', '看向侧面'), ('looking back', '回眸 / 回头看'),
        ('looking up', '抬头看 / 向上看'), ('looking down', '低头看 / 向下看'),
        ('looking at another', '看着对方'), ('eye contact', '目光接触 / 对视'),
        ('looking afar', '眺望远方'), ('staring', '凝视'),
        ('closed eyes', '闭眼'), ('one eye closed', '单眼闭合 / 眨眼'),
        ('wink', '眨眼'), ('half-closed eyes', '半闭眼'), ('narrowed eyes', '眯眼'),
        ('wide-eyed', '睁大眼睛'), ('jitome', '半睁眼 / 死鱼眼'),
        ('tsurime', '上挑眼'), ('tareme', '下垂眼'), ('sparkling eyes', '闪亮双眸'),
        ('glowing eyes', '发光眼睛'), ('empty eyes', '无神眼睛'),
        ('heart-shaped pupils', '爱心瞳孔'), ('star-shaped pupils', '星形瞳孔'),
        ('slit pupils', '竖瞳'), ('ringed eyes', '环形瞳'), ('no pupils', '无瞳孔'),
        ('long eyelashes', '长睫毛'), ('eyeliner', '眼线'), ('eyeshadow', '眼影'),
    ),
    '动作': (
        ('standing', '站立'), ('sitting', '坐姿'), ('squatting', '蹲姿'),
        ('kneeling', '跪姿'), ('seiza', '正坐'), ('cross-legged', '盘腿坐'),
        ('crossed legs', '交叉双腿 / 翘腿'), ('knees up', '屈膝'),
        ('hugging own legs', '抱膝'), ('lying', '躺姿'), ('on back', '仰卧'),
        ('on side', '侧卧'), ('on stomach', '俯卧'), ('sleeping', '睡觉'),
        ('walking', '行走'), ('running', '跑步'), ('jumping', '跳跃'),
        ('dancing', '跳舞'), ('spinning', '旋转'), ('flying', '飞行'),
        ('floating', '漂浮'), ('falling', '坠落'), ('swimming', '游泳'),
        ('stretching', '伸懒腰 / 伸展'), ('leaning forward', '身体前倾'),
        ('leaning back', '身体后仰'), ('leaning against wall', '靠墙'),
        ('head tilt', '歪头'), ('head down', '低头'), ('head back', '仰头'),
        ('turning around', '转身'), ('facing viewer', '面向观众'),
        ('facing away', '背向观众'), ('back-to-back', '背靠背'),
        ('side-by-side', '并肩'), ('hug', '拥抱'), ('holding hands', '牵手'),
        ('arms up', '双臂举起'), ('arm up', '单臂举起'), ('outstretched arms', '张开双臂'),
        ('crossed arms', '抱臂 / 双臂交叉'), ('arms behind back', '双手背后'),
        ('hands on hips', '双手叉腰'), ('hand on hip', '单手叉腰'),
        ('hands in pockets', '双手插兜'), ('hand in hair', '手摸头发'),
        ('hand on own cheek', '手贴脸颊'), ('hand on own chin', '手托下巴'),
        ('hand over mouth', '捂嘴'), ('covering eyes', '遮眼'), ('covering face', '捂脸'),
        ('reaching out', '伸手'), ('reaching towards viewer', '向镜头伸手'),
        ('open hand', '张开手掌'), ('clenched hand', '握拳'), ('pointing', '指向'),
        ('waving', '挥手'), ('salute', '敬礼'), ('v', '剪刀手 / 比耶'),
        ('double v', '双手比耶'), ('heart hands', '双手比心'), ('peace sign', '胜利手势'),
        ('holding', '手持'), ('holding umbrella', '撑伞'), ('holding flower', '手持花朵'),
        ('holding book', '拿书'), ('holding cup', '端杯子'), ('holding phone', '拿手机'),
        ('reading', '阅读'), ('writing', '写字'), ('drawing', '画画'),
        ('eating', '吃东西'), ('drinking', '喝饮料'), ('singing', '唱歌'),
        ('playing instrument', '演奏乐器'), ('riding bicycle', '骑自行车'),
        ('fighting stance', '战斗姿态'), ('holding sword', '持剑'), ('aiming', '瞄准'),
    ),
    '发型': (
        ('long hair', '长发'), ('very long hair', '超长发'), ('short hair', '短发'),
        ('very short hair', '超短发'), ('medium hair', '中长发'), ('shoulder-length hair', '齐肩发'),
        ('straight hair', '直发'), ('wavy hair', '波浪发'), ('curly hair', '卷发'),
        ('fluffy hair', '蓬松头发'), ('messy hair', '凌乱头发'), ('wet hair', '湿发'),
        ('windblown hair', '随风飘动的头发'), ('floating hair', '飘浮头发'),
        ('hair down', '披发'), ('bob cut', '波波头'), ('hime cut', '姬发式 / 公主切'),
        ('wolf cut', '狼尾发型'), ('pixie cut', '精灵短发'), ('asymmetrical hair', '不对称发型'),
        ('ponytail', '马尾'), ('high ponytail', '高马尾'), ('low ponytail', '低马尾'),
        ('side ponytail', '侧马尾'), ('twintails', '双马尾'), ('low twintails', '低双马尾'),
        ('short twintails', '短双马尾'), ('half updo', '半扎发'), ('hair bun', '丸子头 / 发髻'),
        ('double bun', '双丸子头'), ('braid', '辫子 / 编发'), ('single braid', '单麻花辫'),
        ('twin braids', '双麻花辫'), ('side braid', '侧编发'), ('french braid', '法式编发'),
        ('braided bun', '编发盘髻'), ('crown braid', '环形编发'),
        ('bangs', '刘海'), ('blunt bangs', '齐刘海'), ('parted bangs', '分开刘海'),
        ('swept bangs', '斜刘海'), ('hair between eyes', '眉间发丝'),
        ('hair over one eye', '头发遮单眼'), ('hair over eyes', '头发遮眼'),
        ('sidelocks', '鬓发'), ('ahoge', '呆毛'), ('antenna hair', '天线呆毛'),
        ('drill hair', '螺旋卷发'), ('hair intakes', '蓬起的前发'),
    ),
    '发色': (
        ('black hair', '黑发'), ('brown hair', '棕发 / 褐发'), ('blonde hair', '金发'),
        ('white hair', '白发'), ('silver hair', '银发'), ('grey hair', '灰发'),
        ('blue hair', '蓝发'), ('light blue hair', '浅蓝发'), ('dark blue hair', '深蓝发'),
        ('aqua hair', '水蓝发'), ('green hair', '绿发'), ('purple hair', '紫发'),
        ('pink hair', '粉发'), ('red hair', '红发'), ('orange hair', '橙发'),
        ('light brown hair', '浅棕发'), ('dark brown hair', '深棕发'),
        ('multicolored hair', '多色头发'), ('two-tone hair', '双色发'),
        ('gradient hair', '渐变发色'), ('streaked hair', '挑染头发'),
        ('colored tips', '发梢染色'), ('colored inner hair', '内层染发'),
    ),
    '瞳色': (
        ('blue eyes', '蓝眼 / 蓝瞳'), ('red eyes', '红眼 / 红瞳'),
        ('green eyes', '绿眼 / 绿瞳'), ('brown eyes', '棕眼 / 褐瞳'),
        ('yellow eyes', '黄眼 / 金瞳'), ('purple eyes', '紫眼 / 紫瞳'),
        ('aqua eyes', '水蓝瞳'), ('pink eyes', '粉色眼睛 / 粉瞳'),
        ('grey eyes', '灰瞳'), ('black eyes', '黑瞳'), ('white eyes', '白瞳'),
        ('orange eyes', '橙瞳'), ('amber eyes', '琥珀色眼睛'),
        ('heterochromia', '异色瞳 / 鸳鸯眼'), ('multicolored eyes', '多色眼睛'),
        ('gradient eyes', '渐变瞳色'),
    ),
    '外貌': (
        ('fair skin', '白皙皮肤'), ('pale skin', '苍白肤色'), ('dark skin', '深肤色'),
        ('tan', '小麦肤色'), ('freckles', '雀斑'), ('mole', '痣'),
        ('mole under eye', '泪痣'), ('scar', '伤疤'), ('tattoo', '纹身'),
        ('makeup', '化妆'), ('lipstick', '口红'), ('red lips', '红唇'),
        ('thick eyebrows', '浓眉'), ('thin eyebrows', '细眉'), ('forehead', '额头'),
        ('beard', '胡须'), ('mustache', '八字胡'), ('muscular', '肌肉发达'),
        ('tall', '高个子'), ('height difference', '身高差'), ('pointy ears', '尖耳'),
        ('animal ears', '兽耳'), ('cat ears', '猫耳'), ('fox ears', '狐耳'),
        ('rabbit ears', '兔耳'), ('dog ears', '犬耳'), ('wolf ears', '狼耳'),
        ('horns', '角'), ('antlers', '鹿角'), ('wings', '翅膀'),
        ('angel wings', '天使翅膀'), ('feathered wings', '羽翼'),
        ('tail', '尾巴'), ('fox tail', '狐狸尾巴'), ('cat tail', '猫尾'),
    ),
    '服饰': (
        ('dress', '连衣裙'), ('white dress', '白色连衣裙'), ('black dress', '黑色连衣裙'),
        ('red dress', '红色连衣裙'), ('blue dress', '蓝色连衣裙'), ('long dress', '长裙礼服'),
        ('sundress', '夏日吊带裙'), ('wedding dress', '婚纱'), ('evening gown', '晚礼服'),
        ('frilled dress', '荷叶边连衣裙'), ('floral print', '花卉印花'), ('apron', '围裙'),
        ('skirt', '半身裙'), ('pleated skirt', '百褶裙'), ('plaid skirt', '格子裙'),
        ('long skirt', '长裙'), ('black skirt', '黑裙'), ('blue skirt', '蓝裙'),
        ('shirt', '衬衫'), ('white shirt', '白衬衫'), ('collared shirt', '翻领衬衫'),
        ('t-shirt', '短袖上衣 / T恤'), ('blouse', '女式衬衫'), ('sweater', '毛衣'),
        ('turtleneck', '高领'), ('turtleneck sweater', '高领毛衣'),
        ('cardigan', '开衫'), ('vest', '背心 / 马甲'), ('hoodie', '连帽衫 / 卫衣'),
        ('hood up', '戴上兜帽'), ('hood down', '放下兜帽'), ('jacket', '夹克'),
        ('denim jacket', '牛仔夹克'), ('leather jacket', '皮夹克'), ('blazer', '西装外套'),
        ('coat', '大衣'), ('trench coat', '风衣'), ('raincoat', '雨衣'),
        ('cape', '披肩 / 披风'), ('cloak', '斗篷'), ('suit', '西装'),
        ('pants', '长裤'), ('shorts', '短裤'), ('jeans', '牛仔裤'),
        ('overalls', '背带裤'), ('suspenders', '吊裤带'), ('belt', '腰带'),
        ('uniform', '制服'), ('school uniform', '校服'), ('serafuku', '水手服'),
        ('sailor collar', '水手领'), ('military uniform', '军装'), ('maid', '女仆装'),
        ('labcoat', '白大褂'), ('sportswear', '运动服'), ('tracksuit', '运动套装'),
        ('pajamas', '睡衣'), ('casual', '休闲装'), ('formal', '正装'),
        ('winter clothes', '冬装'), ('armor', '盔甲'), ('robe', '长袍'),
        ('japanese clothes', '日式服饰'), ('kimono', '和服'), ('yukata', '浴衣'),
        ('haori', '羽织'), ('obi', '和服腰带'), ('hakama', '袴'),
        ('chinese clothes', '中式服饰'), ('china dress', '旗袍'), ('hanfu', '汉服'),
        ('long sleeves', '长袖'), ('short sleeves', '短袖'), ('sleeveless', '无袖'),
        ('wide sleeves', '宽袖'), ('puffy sleeves', '泡泡袖'), ('frills', '荷叶边'),
        ('lace trim', '蕾丝花边'), ('fur trim', '毛绒镶边'), ('striped', '条纹'),
        ('plaid', '格纹'), ('polka dot', '波点图案'), ('embroidery', '刺绣'),
    ),
    '鞋袜': (
        ('white thighhighs', '白丝 / 白色过膝袜'), ('black thighhighs', '黑丝 / 黑色过膝袜'),
        ('thighhighs', '过膝长袜'), ('striped thighhighs', '条纹过膝袜'),
        ('pantyhose', '连裤袜 / 丝袜'), ('black pantyhose', '黑色连裤袜 / 黑丝'),
        ('white pantyhose', '白色连裤袜 / 白丝'), ('leggings', '打底裤'),
        ('kneehighs', '及膝袜'), ('white kneehighs', '白色及膝袜'),
        ('black kneehighs', '黑色及膝袜'), ('socks', '袜子'), ('ankle socks', '短袜'),
        ('white socks', '白袜'), ('black socks', '黑袜'), ('loose socks', '泡泡袜'),
        ('shoes', '鞋子'), ('sneakers', '运动鞋'), ('boots', '靴子'),
        ('ankle boots', '短靴'), ('knee boots', '长筒靴'), ('high heels', '高跟鞋'),
        ('loafers', '乐福鞋'), ('sandals', '凉鞋'), ('slippers', '拖鞋'),
        ('mary janes', '玛丽珍鞋'), ('barefoot', '赤脚'),
    ),
    '配饰': (
        ('glasses', '眼镜'), ('round eyewear', '圆框眼镜'), ('sunglasses', '太阳镜'),
        ('eyepatch', '眼罩'), ('mask', '面具 / 口罩'), ('headphones', '耳机'),
        ('hat', '帽子'), ('straw hat', '草帽'), ('beret', '贝雷帽'),
        ('witch hat', '魔女帽'), ('baseball cap', '棒球帽'), ('crown', '皇冠'),
        ('tiara', '头冠'), ('halo', '光环'), ('hair ornament', '发饰'),
        ('hairclip', '发夹'), ('hairpin', '发簪'), ('hair flower', '发花'),
        ('hair bow', '蝴蝶结发饰'), ('hair ribbon', '发带 / 丝带发饰'),
        ('hairband', '发箍'), ('headband', '头带'), ('flower wreath', '花冠'),
        ('ribbon', '丝带'), ('bow', '蝴蝶结'), ('bowtie', '领结'), ('necktie', '领带'),
        ('scarf', '围巾'), ('red scarf', '红围巾'), ('choker', '颈饰'),
        ('jewelry', '珠宝'), ('earrings', '耳环'), ('necklace', '项链'),
        ('pendant', '吊坠'), ('bracelet', '手链'), ('ring', '戒指'),
        ('wristwatch', '手表'), ('gloves', '手套'), ('white gloves', '白手套'),
        ('black gloves', '黑手套'), ('fingerless gloves', '半指手套'),
        ('bag', '包'), ('backpack', '背包'), ('shoulder bag', '单肩包'),
    ),
    '背景': (
        ('simple background', '简单背景 / 纯色背景'), ('white background', '白色背景'),
        ('black background', '黑色背景'), ('grey background', '灰色背景'),
        ('blue background', '蓝色背景'), ('pink background', '粉色背景'),
        ('gradient background', '渐变背景'), ('transparent background', '透明背景'),
        ('abstract background', '抽象背景'), ('floral background', '花卉背景'),
        ('outdoors', '户外 / 室外'), ('indoors', '室内'), ('sky', '天空'),
        ('blue sky', '蓝天'), ('cloud', '云'), ('cloudy sky', '多云天空'),
        ('clouds', '云朵'), ('sun', '太阳'), ('sunrise', '日出'),
        ('sunset', '日落 / 夕阳'), ('dawn', '黎明'), ('dusk', '黄昏'),
        ('morning', '清晨'), ('day', '白天'), ('night', '夜晚'), ('night sky', '夜空'),
        ('starry sky', '星空'), ('star (sky)', '星星'), ('shooting star', '流星'),
        ('milky way', '银河'), ('moon', '月亮'), ('full moon', '满月'),
        ('crescent moon', '弯月'), ('aurora', '极光'), ('space', '宇宙 / 太空'),
        ('planet', '行星'), ('rainbow', '彩虹'), ('rain', '下雨 / 雨天'),
        ('raindrops', '雨滴'), ('snow', '雪'), ('snowing', '下雪'),
        ('fog', '雾气'), ('wind', '风'), ('lightning', '闪电'),
        ('spring (season)', '春天'), ('summer', '夏天'), ('autumn', '秋天'), ('winter', '冬天'),
        ('nature', '自然风光'), ('forest', '森林'), ('tree', '树木'),
        ('bamboo forest', '竹林'), ('pine tree', '松树'), ('grass', '草地'),
        ('field', '田野'), ('meadow', '草甸'), ('flower field', '花田'),
        ('flower', '花朵'), ('rose', '玫瑰'), ('sunflower', '向日葵'),
        ('hydrangea', '绣球花'), ('wisteria', '紫藤花'), ('lotus', '莲花'),
        ('cherry blossoms', '樱花'), ('petals', '花瓣'), ('falling petals', '飘落花瓣'),
        ('leaves', '树叶'), ('autumn leaves', '秋叶 / 红叶'), ('falling leaves', '落叶'),
        ('mountain', '山脉'), ('snowy mountain', '雪山'), ('cliff', '悬崖'),
        ('desert', '沙漠'), ('cave', '洞穴'), ('water', '水面'), ('ocean', '海洋'),
        ('beach', '海滩'), ('waves', '海浪'), ('underwater', '水下'),
        ('lake', '湖泊'), ('river', '河流'), ('waterfall', '瀑布'), ('pond', '池塘'),
    ),
    '场景': (
        ('city', '城市'), ('cityscape', '城市景观'), ('city lights', '城市灯光'),
        ('building', '建筑'), ('skyscraper', '摩天大楼'), ('street', '街道'),
        ('alley', '小巷'), ('road', '道路'), ('crosswalk', '斑马线'),
        ('street lamp', '路灯'), ('bridge', '桥梁'), ('stairs', '楼梯'),
        ('rooftop', '屋顶 / 天台'), ('balcony', '阳台'), ('fence', '围栏'),
        ('park', '公园'), ('garden', '花园'), ('bench', '长椅'), ('fountain', '喷泉'),
        ('village', '村庄'), ('countryside', '乡村'), ('castle', '城堡'),
        ('ruins', '废墟'), ('church', '教堂'), ('shrine', '神社'), ('torii', '鸟居'),
        ('festival', '节日祭典'), ('fireworks', '烟花'), ('lantern', '灯笼'),
        ('train station', '火车站'), ('train', '列车'), ('railroad tracks', '铁轨'),
        ('car', '汽车'), ('bicycle', '自行车'), ('boat', '小船'), ('airplane', '飞机'),
        ('room', '房间'), ('bedroom', '卧室'), ('living room', '客厅'),
        ('kitchen', '厨房'), ('classroom', '教室'), ('library', '图书馆'),
        ('bookstore', '书店'), ('cafe', '咖啡厅'), ('restaurant', '餐厅'),
        ('office', '办公室'), ('hallway', '走廊'), ('stage', '舞台'),
        ('window', '窗户'), ('curtains', '窗帘'), ('door', '门'),
        ('mirror', '镜子'), ('table', '桌子'), ('desk', '书桌'),
        ('chair', '椅子'), ('sofa', '沙发'), ('bed', '床'), ('pillow', '枕头'),
        ('bookshelf', '书架'), ('book', '书本'), ('lamp', '灯具'),
        ('potted plant', '盆栽'), ('vase', '花瓶'), ('bouquet', '花束'),
        ('umbrella', '雨伞'), ('camera', '相机'), ('smartphone', '智能手机'),
        ('headset', '头戴耳麦'), ('computer', '电脑'), ('guitar', '吉他'),
        ('piano', '钢琴'), ('violin', '小提琴'), ('teacup', '茶杯'), ('coffee', '咖啡'),
        ('cake', '蛋糕'), ('ice cream', '冰淇淋'), ('fruit', '水果'),
        ('sword', '剑'), ('katana', '武士刀'), ('staff', '法杖'), ('magic circle', '魔法阵'),
    ),
    '画风': (
        ('artist collaboration', '画师合作（负权融合）'),
    ),
    '风格': (
        ('anime style', '动漫风格'), ('anime coloring', '动画上色'),
        ('anime screencap', '动画截图'), ('manga', '漫画风格'),
        ('chibi', 'Q版 / 迷你人物'), ('super deformed', '夸张头身比'),
        ('realistic', '写实'), ('photorealistic', '照片级写实'), ('semi-realistic', '半写实'),
        ('3d', '三维渲染'), ('low poly', '低多边形'), ('pixel art', '像素画'),
        ('digital art', '数字艺术'), ('digital painting', '数字绘画 / 板绘'),
        ('traditional media', '传统媒介 / 手绘'), ('watercolor (medium)', '水彩画'),
        ('oil painting (medium)', '油画'), ('acrylic paint (medium)', '丙烯画'),
        ('ink (medium)', '墨水画'), ('ink wash painting', '水墨画'),
        ('colored pencil (medium)', '彩铅画'), ('pencil (medium)', '铅笔画'),
        ('pastel (medium)', '粉彩画'), ('marker (medium)', '马克笔画'),
        ('sketch', '草图 / 素描'), ('rough sketch', '速写'), ('doodle', '涂鸦'),
        ('lineart', '线稿'), ('clean lineart', '干净线稿'), ('thick outlines', '粗轮廓线'),
        ('lineless', '无线稿'), ('flat color', '平涂'), ('cel shading', '赛璐璐上色'),
        ('soft shading', '柔和阴影'), ('painterly', '绘画感 / 厚涂'),
        ('brush strokes', '笔触'), ('crosshatching', '交叉排线'), ('screentones', '网点'),
        ('monochrome', '单色'), ('greyscale', '灰度 / 黑白'), ('sepia', '棕褐色调'),
        ('limited palette', '有限配色'), ('pastel colors', '柔和粉彩色'),
        ('vivid colors', '鲜艳色彩'), ('colorful', '多彩'), ('muted colors', '低饱和色彩'),
        ('warm colors', '暖色调'), ('cool colors', '冷色调'), ('gradient', '渐变色'),
        ('retro artstyle', '复古画风'), ('1980s (style)', '八十年代风格'),
        ('1990s (style)', '九十年代风格'), ('art nouveau', '新艺术风格'),
        ('art deco', '装饰艺术'), ('ukiyo-e', '浮世绘'), ('stained glass', '彩色玻璃'),
        ('gothic', '哥特风格'), ('fantasy', '奇幻'), ('magic', '魔法'),
        ('science fiction', '科幻'), ('cyberpunk', '赛博朋克'), ('steampunk', '蒸汽朋克'),
        ('surreal', '超现实'), ('abstract', '抽象'), ('minimalist', '极简主义'),
        ('concept art', '概念设计'), ('character design', '角色设计'),
    ),
    '负面': (
        ('worst quality', '最差质量 / 最低画质'), ('bad quality', '劣质画面'),
        ('low quality', '低质量 / 低画质'), ('normal quality', '普通质量'),
        ('displeasing', '缺乏美感'), ('very displeasing', '极不美观'),
        ('lowres', '低分辨率'), ('blurry', '模糊'), ('pixelated', '像素化'),
        ('jpeg artifacts', '压缩伪影'), ('compression artifacts', '压缩失真'),
        ('noise', '噪点'), ('grainy', '颗粒感'), ('scan artifacts', '扫描瑕疵'),
        ('overexposed', '过曝'), ('underexposed', '曝光不足'),
        ('oversaturated', '过饱和'), ('washed out', '色彩发白'),
        ('unfinished', '未完成'), ('messy', '杂乱'), ('ugly', '丑陋'),
        ('bad anatomy', '人体结构错误 / 崩坏'), ('bad proportions', '比例错误'),
        ('bad perspective', '透视错误'), ('bad hands', '手部错误 / 坏手'),
        ('bad feet', '脚部错误'), ('bad face', '面部错误'), ('bad eyes', '眼睛错误'),
        ('poorly drawn hands', '手部绘制糟糕'), ('poorly drawn face', '面部绘制糟糕'),
        ('extra fingers', '多余手指 / 多指'), ('missing fingers', '缺少手指'),
        ('fewer digits', '手指数目不足'), ('extra digits', '额外指头'),
        ('fused fingers', '手指粘连'), ('too many fingers', '手指过多'),
        ('extra hands', '多余的手'), ('extra arms', '多余手臂'),
        ('extra legs', '多余腿部'), ('extra limbs', '多余肢体'),
        ('missing limbs', '缺少肢体'), ('disconnected limbs', '肢体断连'),
        ('deformed', '变形'), ('mutated hands', '畸形手'), ('long neck', '脖子过长'),
        ('cross-eyed', '对眼'), ('asymmetrical eyes', '眼睛不对称'),
        ('duplicate', '重复主体'), ('multiple heads', '多个头部'),
        ('cropped', '不完整裁切'), ('cropped head', '头部裁切'),
        ('text', '文字'), ('english text', '英文文字'), ('chinese text', '中文文字'),
        ('japanese text', '日文文字'), ('watermark', '水印'), ('signature', '签名'),
        ('artist name', '画师名'), ('username', '用户名'), ('logo', '标志'),
        ('copyright name', '版权名称'), ('url', '网址'), ('date', '日期'),
        ('speech bubble', '对话气泡'), ('censored', '遮挡 / 打码'),
        ('error', '错误'), ('mosaic censoring', '马赛克'), ('too many watermarks', '大量水印'),
    ),
}

BUILTIN_TAGS = tuple(
    {'tag': tag, 'zh': zh, 'cat': category}
    for category, entries in _GROUPS.items() for tag, zh in entries
)


def _key(tag):
    return re.sub(r'[\s_]+', '', tag.casefold())


_KNOWN = frozenset(_key(item['tag']) for item in BUILTIN_TAGS)
MAX_LOCAL = 1500


def _snapshot_texts(snapshot):
    for owner in (snapshot, *snapshot.get('characters', ())):
        for side in ('positive', 'negative'):
            yield owner.get(side)
            if owner.get('core'):
                yield owner['core'].get(side)
            for chunk in owner.get('prompt_chunks', {}).get(side, ()):
                if chunk['enabled']:
                    yield chunk['text']


def _local_tags(styles, bundles, images):
    # Repeated prompts across a batch count towards frequency but are parsed once.
    prompts = Counter()
    names = {}
    full = {row['key']: row['value'] for row in bundles}
    for row in styles:
        # For full cards, text is a copy of the positive side or a placeholder.
        texts = (_snapshot_texts(json.loads(full[row['id']])) if row['id'] in full
                 else (row['text'],))
        for text in texts:
            if text:
                prompts[text] += 1
                names[text] = row['name']
    for row in images:
        prompts.update(text for text in _snapshot_texts(json.loads(row['snapshot'])) if text)

    counts = Counter()
    entries = {}
    for prompt, frequency in prompts.items():
        category = '本地收藏' if prompt in names else '本地图库'
        for leaf in _leaves(prompt):
            tag = leaf['raw']
            key = _key(tag)
            if not key or key in _KNOWN:
                continue
            counts[key] += frequency
            if key not in entries:
                label = '画师标签' if key.startswith('artist:') else '自定义词'
                entries[key] = {'tag': tag, 'zh': names.get(prompt) or label, 'cat': category}
    return tuple(entries[key] for key, _ in counts.most_common(MAX_LOCAL))


def prompt_tag_index(store):
    with store.lock:
        conn = store._connection()
        # Same-connection writes and commits from other connections, respectively.
        stamp = conn, conn.total_changes, conn.execute('PRAGMA data_version').fetchone()[0]
        cached = store._prompt_tag_cache
        if cached and cached[0] == stamp:
            return [item.copy() for item in cached[1]]
        styles = store.run("""
            SELECT json_extract(value,'$.id') AS id, json_extract(value,'$.name') AS name,
                   json_extract(value,'$.text') AS text
            FROM json_each((SELECT value FROM state WHERE key=?)) LIMIT ?
        """, (ARTIST_STYLES, MAX_LOCAL))
        bundles = store.run("""
            SELECT key,value FROM json_each((SELECT value FROM state WHERE key=?)) LIMIT ?
        """, (BUNDLES_KEY, MAX_LOCAL))
        images = store.run("""
            SELECT snapshot FROM images WHERE snapshot IS NOT NULL
            ORDER BY created DESC,id LIMIT 200
        """)
        committed = not conn.in_transaction

    # Parsing never holds the draft writer's lock. Never cache an uncommitted view.
    rows = BUILTIN_TAGS + _local_tags(styles, bundles, images)
    if committed:
        with store.lock:
            store._prompt_tag_cache = stamp, rows
    return [item.copy() for item in rows]
