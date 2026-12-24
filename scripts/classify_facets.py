#!/usr/bin/env python3
"""Fill optional semantic facets from curated sets and conservative title rules.

The script never overwrites an existing info.reaction/form/topic/scene value.
Run without --apply to preview; run with --apply to write the JSON files.
"""

from __future__ import annotations

import argparse
import collections
import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]

TOPIC_PRIORITY = ["campus", "art", "food", "fantasy", "animals", "daily"]
TOPIC_SETS = {
    "campus": {"campus-emblems"},
    "art": {"art-gallery", "pop", "posters-and-graphic-design", "artifacts-and-archaeology", "tarot"},
    "food": {
        "bakery", "food-break", "food-question-series", "sushi-menu", "fries-and-chips",
        "coffee-and-tea", "hot-meals", "drinks", "kitchen-chaos",
    },
    "fantasy": {
        "angels-and-divinity", "royalty-and-knights", "dark-fantasy", "superheroes",
        "dragon", "nairuto", "nai-valorant", "zodiac-signs", "space-frog",
    },
    "animals": {
        "animal-forms", "bird-friends", "insect-forms", "sea-animals", "land-mammals",
        "dinosaurs-and-fantastic-beasts", "zodiac",
    },
    "daily": {
        "off-duty", "workday-rhythm", "sleep-and-rest", "phone-and-selfie", "late-night-scenes",
        "rainy-days", "sunset-and-dusk", "snow-days", "stairs-and-corridors", "dance-party",
        "sports-and-exercise", "music-and-instruments", "romance-and-affection", "city-scenes",
        "vehicles-and-rides", "furniture-and-home", "appliances-and-tools", "toys-and-playground",
        "frog-group-portraits", "portraits", "window", "commute", "laundry", "hideouts",
        "floor-plans", "tiny", "gravity", "scenic-wallpapers", "sea-and-ocean",
        "mountains-and-canyons", "clouds-and-sky", "forest-frog", "flower-fields",
        "freshwater-shorelines", "autumn-leaves", "light-shadow-reflections", "world-landmarks",
        "pool-and-water-play", "flips-and-gymnastics", "paper-and-pages", "y2k-nonmainstream",
        "volcano", "reading-and-learning",
    },
}
TOPIC_WORDS = {
    "campus": [
        "大学", "学校", "校园", "学院", "校徽", "学生", "老师", "同学", "毕业", "学士",
        "博士", "硕士", "教授", "上课", "考试", "作业", "图书馆", "教室",
    ],
    "art": [
        "艺术", "绘画", "海报", "复古", "抽象", "风格", "梵高", "莫奈", "蒙娜丽莎",
        "达芬奇", "毕加索", "克里姆特", "马蒂斯", "蒙德里安", "康定斯基", "马列维奇",
        "杜尚", "达达", "至上主义", "超现实主义", "波普", "浮世绘", "水墨", "书法",
        "雕塑", "石像", "涂鸦", "壁画", "博物馆", "画廊", "展览", "摄影", "相机",
        "电影", "动画", "漫画", "插画", "原画", "名画", "世界名画", "致敬", "总统山", "复活节岛",
    ],
    "food": [
        "美食", "食物", "吃饭", "喝", "米饭", "面条", "面包", "包子", "便当", "蛋糕",
        "薯条", "薯片", "寿司", "西瓜", "哈密瓜", "葡萄", "草莓", "桃子", "橘子",
        "香蕉", "苹果", "梨", "番茄", "茄子", "土豆", "奶茶", "咖啡", "可乐",
        "酒", "冰淇淋", "糖", "辣椒", "烧烤", "火锅", "外卖", "餐厅", "饭店", "酒店",
    ],
    "fantasy": [
        "魔法", "恶魔", "天使", "骑士", "公主", "王子", "国王", "女王", "皇帝", "总统",
        "龙", "恐龙", "怪兽", "怪物", "克苏鲁", "神话", "神佛", "神圣", "神灵", "神殿",
        "圣母", "佛祖", "宙斯", "圣光", "显圣", "上帝", "天堂", "地狱", "幽灵", "僵尸",
        "吸血鬼", "忍者", "武士", "剑", "拔剑", "战斗", "超能力", "变身", "霸者",
        "灭霸", "虚空", "小丑", "蝙蝠侠", "蜘蛛侠", "奥特曼", "高达", "机器人",
        "外星", "宇宙", "银河", "星球", "飞船",
    ],
    "animals": [
        "奶猫", "奶狗", "奶兔", "奶熊", "奶鸡", "奶鸭", "奶鱼", "奶鲸", "奶海豚", "奶鲨",
        "奶豚", "奶豹", "奶虎", "奶狮", "奶狼", "奶狐", "奶狸", "奶鹿", "奶牛", "奶羊",
        "奶猪", "奶鸟", "奶鸽", "奶燕", "奶鹦鹉", "奶龟", "奶蛇", "奶蜥", "奶虫", "奶蝶",
        "奶蜂", "奶蝎", "奶蜘蛛", "奶蚂蚁", "奶螳螂", "奶蟑螂", "奶飞蛾", "奶企鹅",
        "奶天鹅", "奶鸳鸯", "奶鹰", "奶鹫", "奶鸮", "奶猫头鹰",
    ],
    "daily": [
        "日常", "睡觉", "起床", "刷牙", "洗脸", "洗澡", "做饭", "洗衣", "晾衣", "打扫",
        "卫生", "逛街", "购物", "超市", "商场", "医院", "医生", "药店", "银行", "取钱",
        "快递", "打车", "开车", "骑车", "散步", "跑步", "健身", "运动", "篮球", "足球",
        "游泳", "钓鱼", "爬山", "旅游", "公园", "海边", "沙滩", "草原", "森林", "雪山",
        "星空", "夕阳", "晚霞", "雨天", "下雨", "下雪", "云海", "云端", "花田", "花海",
        "树木", "草地", "草坪",
    ],
}

REACTION_SETS = {"laugh": {"laugh-out-loud"}}
REACTION_WORDS = {
    "laugh": [
        "大笑", "狂笑", "笑死", "憋笑", "绷不住", "开怀", "笑出", "欢声笑语",
        "捧腹大笑", "爆笑", "笑开花", "没忍住笑", "笑到", "笑出水面",
    ],
}

SCENE_PRIORITY = ["holiday", "weather", "work", "study", "indoor", "outdoor"]
SCENE_SETS = {
    "holiday": {"festival-frog"},
    "weather": {"rainy-days", "snow-days", "sunset-and-dusk", "clouds-and-sky"},
    "work": {"workday-rhythm"},
    "study": {"naiwa-big-learning", "reading-and-learning"},
    "indoor": {
        "furniture-and-home", "appliances-and-tools", "kitchen-chaos", "late-night-scenes",
        "reading-and-learning", "sleep-and-rest", "window",
    },
    "outdoor": {
        "scenic-wallpapers", "sea-and-ocean", "mountains-and-canyons", "forest-frog",
        "flower-fields", "sports-and-exercise", "rainy-days", "snow-days",
        "freshwater-shorelines", "autumn-leaves",
        "world-landmarks", "pool-and-water-play",
    },
}
SCENE_WORDS = {
    "holiday": [
        "圣诞", "新年", "春节", "元旦", "中秋", "端午", "清明", "劳动节", "国庆",
        "情人节", "万圣节", "感恩节", "复活节", "生日", "祝福", "拜年", "红包", "灯笼", "烟花",
    ],
    "weather": [
        "下雨", "雨天", "雨夜", "下雪", "雪天", "雪山", "雪地", "夕阳", "晚霞", "日落",
        "日出", "月亮", "太阳", "星星", "星空", "云海", "云端", "乌云", "闪电", "打雷",
        "风雨", "风雪",
    ],
    "work": [
        "上班", "打工", "加班", "同事", "职场", "办公", "邮件", "会议",
        "摸鱼", "下班", "通勤", "地铁", "公交", "车站", "赶地铁", "职业", "厨师", "医生",
        "警察", "保安", "工人", "农民", "服务员", "白领", "西装", "制服",
    ],
    "study": [
        "学习", "上课", "下课", "作业", "考试", "老师", "学生", "同学",
        "教室", "图书馆", "读书", "看书", "写作业", "答辩", "毕业", "学士",
        "博士", "教授",
    ],
    "indoor": [
        "室内", "家里", "房间", "卧室", "客厅", "厨房", "卫生间", "浴室", "厕所", "沙发",
        "床", "被子", "枕头", "窗边", "窗前", "门口", "门洞", "走廊", "楼梯", "电梯",
        "书店", "咖啡店", "咖啡馆", "餐厅", "饭店", "酒店", "办公室", "工位", "教室",
        "图书馆", "博物馆", "画廊", "电影院", "商店", "超市", "商场", "医院", "银行", "洗衣店",
        "飞船", "驾驶舱", "站票", "靠窗",
    ],
    "outdoor": [
        "户外", "海边", "沙滩", "草原", "森林", "雪山", "山地", "山谷", "峡谷", "田野",
        "田间", "花园", "花田", "花海", "公园", "街道", "小巷", "广场", "桥", "公路",
        "马路", "操场", "球场", "篮球场", "足球场", "游泳池", "河边", "湖边", "池塘",
        "海里", "海上", "海底", "水下", "天空", "云端", "云海", "月球", "月牙",
        "岛上", "草地", "草坪", "雪地", "雨夜", "街头", "屋顶", "天台", "阳台",
    ],
}

FORM_SETS = {
    "animal": {
        "animal-forms", "bird-friends", "insect-forms", "sea-animals", "land-mammals",
        "dinosaurs-and-fantastic-beasts",
    },
    "produce": {"fruit-food-forms"},
    "costume": {
        "frog-fashion", "winter-fashion", "formal-fashion", "superheroes",
        "angels-and-divinity", "royalty-and-knights", "y2k-nonmainstream", "zodiac-signs",
    },
    "object": {"appliances-and-tools", "furniture-and-home", "toys-and-playground"},
}
FORM_WORDS = {
    "animal": [
        "奶猫", "奶狗", "奶兔", "奶熊", "奶鸡", "奶鸭", "奶鱼", "奶鲸", "奶海豚", "奶鲨",
        "奶豚", "奶豹", "奶虎", "奶狮", "奶狼", "奶狐", "奶狸", "奶鹿", "奶牛", "奶羊",
        "奶猪", "奶鸟", "奶鸽", "奶燕", "奶鹦鹉", "奶龟", "奶蛇", "奶蜥", "奶虫", "奶蝶",
        "奶蜂", "奶蝎", "奶蜘蛛", "奶蚂蚁", "奶螳螂", "奶蟑螂", "奶飞蛾", "奶企鹅",
        "奶天鹅", "奶鸳鸯", "奶鹰", "奶鹫", "奶鸮", "奶猫头鹰",
    ],
    "produce": [
        "玉米蛙", "胡萝卜头", "奶番茄", "白萝卜精", "白菜大衣", "奶苹果", "奶葫芦",
        "蕉虑了", "蕉个朋友", "奶榴莲", "奶柠檬", "南瓜小斗篷", "红伞伞",
    ],
    "costume": [
        "换装", "cos", "扮", "扮演", "女仆", "骑士", "公主", "王子", "天使", "恶魔",
        "魔法", "巫师", "圣诞", "吸血鬼", "僵尸", "忍者", "武士", "将军", "皇帝", "总统",
        "国王", "女王", "学士", "博士", "教授", "学生", "老师", "医生", "护士", "警察",
        "保安", "工人", "农民", "厨师", "服务员", "白领", "西装", "制服", "睡衣", "眼镜",
        "帽子", "围巾", "披风", "翅膀", "皇冠", "礼服", "贵族", "红毯", "学院派",
        "校服", "毛衣", "羽绒服", "夹克", "皮衣", "大衣", "裙子", "短裙", "长裙", "连衣裙",
    ],
    "object": [],
}
FORM_PRIORITY = ["animal", "produce", "object", "costume"]


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def build_membership(sets):
    membership = collections.defaultdict(set)
    for item in sets:
        for member in item["members"]:
            membership[member["id"]].add(item["id"])
    return membership


def choose(candidates, priority):
    for value in priority:
        if value in candidates:
            return value
    return None


def title_values(title, words):
    lowered = title.casefold()
    return {key for key, values in words.items() if any(value.casefold() in lowered for value in values)}


def suggestions(entry, set_ids):
    info = entry.get("info") if isinstance(entry.get("info"), dict) else {}
    # 已有逐图检索信息时，留空的维度可能是审阅后的决定。
    if any(info.get(key) for key in ("keywords", "related", "caption", "description")):
        return {}
    result = {}
    title = re.split(r"[-—]{2,}\s*by\s*[:：]", entry["title"], maxsplit=1, flags=re.I)[0]
    if not info.get("reaction"):
        candidates = {key for key, ids in REACTION_SETS.items() if set_ids & ids}
        if not candidates:
            candidates = title_values(title, REACTION_WORDS)
        value = choose(candidates, ["laugh"])
        if value:
            result["reaction"] = [value]
    for field, mapping, words, priority in (
        ("topic", TOPIC_SETS, TOPIC_WORDS, TOPIC_PRIORITY),
        ("scene", SCENE_SETS, SCENE_WORDS, SCENE_PRIORITY),
    ):
        if info.get(field):
            continue
        candidates = {key for key, ids in mapping.items() if set_ids & ids}
        title_candidates = title_values(title, words)
        if field == "topic":
            candidates |= title_candidates
            if "变色龙" in title or "叶海龙" in title:
                candidates.discard("fantasy")
        else:
            if not candidates:
                candidates = title_candidates
            if "复活节岛" in title or "insect-forms" in set_ids:
                candidates.discard("holiday")
            if "tarot" in set_ids:
                candidates.discard("weather")
            if "湖边长椅" in title:
                candidates = {"outdoor"}
            elif "站票" in title or "靠窗" in title:
                candidates = {"indoor"}
        value = choose(candidates, priority)
        if value:
            result[field] = [value]

    if not info.get("form") and "总统山" not in title:
        candidates = {
            key for key, ids in FORM_SETS.items()
            if set_ids & ids
            and not (key == "object" and "奶蛙" in title)
            and not (key == "animal" and any(word in title for word in ("馆", "值班", "保安", "保洁", "隧道", "潜水", "看鱼", "喂鱼", "巡馆", "逃生路线", "开饭啦")))
        }
        if not candidates:
            candidates = title_values(title, FORM_WORDS)
        value = choose(candidates, FORM_PRIORITY)
        if value:
            result["form"] = [value]
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="write changes instead of previewing")
    args = parser.parse_args()

    data_dir = ROOT / "data"
    manifest = load_json(data_dir / "manifest.json")
    sets = load_json(data_dir / "catalog" / "sets.json")["sets"]
    membership = build_membership(sets)
    changes = []
    counts = {field: collections.Counter() for field in ("reaction", "form", "topic", "scene")}

    for role in manifest:
        for subcategory in role["subcategories"]:
            path = data_dir / subcategory["file"]
            entries = load_json(path)
            file_changed = False
            for entry in entries:
                if not isinstance(entry, dict) or not entry.get("id") or not entry.get("title"):
                    continue
                proposed = suggestions(entry, membership[entry["id"]])
                if not proposed:
                    continue
                info = entry.setdefault("info", {})
                for field, values in proposed.items():
                    info[field] = values
                    counts[field][values[0]] += 1
                changes.append((path.relative_to(ROOT).as_posix(), entry["id"], entry["title"], proposed))
                file_changed = True
            if file_changed and args.apply:
                path.write_text(json.dumps(entries, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f" Planned changes: {len(changes)}")
    for field in ("reaction", "form", "topic", "scene"):
        print(f" {field}: {dict(counts[field])}")
    for path, entry_id, title, proposed in changes[:20]:
        print(f" {path} {entry_id} {title} -> {proposed}")
    if len(changes) > 20:
        print(f" ... and {len(changes) - 20} more")
    if not args.apply:
        print("Preview only. Re-run with --apply to write.")


if __name__ == "__main__":
    main()
