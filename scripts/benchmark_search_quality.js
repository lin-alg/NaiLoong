#!/usr/bin/env node
"use strict";

// Run against the current catalog. Compare stable IDs, not result counts or positions.
const { search, index } = require("./benchmark_catalog.js");
const sets = [...index.setById.values()];
const subjects = [
  "晾衣服", "奶罗", "生日", "地铁", "睡觉", "跳舞", "鲜花", "问号", "蓝屏", "塔罗牌",
  "奶蛙", "奶马", "兔子", "晾衣晒云", "十二星坐", "工作", "手机", "笑死", "OK", "心动",
  "大笑", "喝奶茶", "海洋动物", "难过", "下班", "星座", "生肖", "收到", "奶蛋", "雨天",
  "救命", "吃饭", "无语", "高兴", "吃瓜", "小狗", "看鱼", "哭", "打工", "过生日",
  "蛋糕", "奶猫", "奶茄", "摸肚子", "比心", "圣诞节", "电脑开悟", "下楼", "美食", "南京农业大学",
  "哈哈哈", "神金", "摸鱼", "我怀了", "疑惑", "奶猪", "奶兔", "兔", "牛", "面包",
  "茄子", "奶蛙茄子", "奶鸡", "奶鱼", "奶狗", "奶海豚", "奶鼠", "奶蛇", "deepmilk", "无法和你解释",
  "点赞", "西瓜", "上班", "通勤", "节日", "校徽", "奶蛙 手机", "滑倒", "托腮", "摸头",
  "憋笑", "围观", "探头", "工学院", "肚子", "疑问", "苹果", "无奈", "生气", "动物形态",
  ...sets.map(set => set.title)
];
const frames = [
  "^的场景", "我想找一张^", "关于^的表情包", "有没有^的图？", "^ 相关图片", "帮我搜一下^吧",
  "^的那一套", "正在^的奶蛙", "卡通风格的^", "^的高清大图", "有没有^的表情包呀", "求一张^的图",
  "有没有关于^的", "搞笑的^", "我想要一个^的表情", "有没有那种^的表情", "求^的表情包", "^的样子",
  "帮忙找个^", "^的动图", "发我一张^吧", "谁有^那张图", "请问有^吗", "^的表情.jpg",
  "想看看^的样子", "我记得有一张^的表情", "想要^那套", "^的图在哪里", "^表情包求分享", "你有没有^的表情呀"
];
function results(text) {
  return {
    pictures: search.query(index.rows, text).rows.map(row => row.item.id),
    topics: search.searchSets(index, text).map(set => set.id)
  };
}

const stats = {};
const failures = [];
function check(name, query, ok) {
  const group = stats[name] ??= { total: 0, failed: 0 };
  group.total++;
  if (!ok) {
    group.failed++;
    failures.push({ name, query });
  }
}
for (const subject of subjects) {
  const base = results(subject);
  for (const frame of frames) {
    const query = frame.replace("^", () => subject);
    const actual = results(query);
    for (const [key, ids] of Object.entries(base)) {
      if (!ids.length) continue;
      const found = new Set(actual[key]);
      check(key, query, ids.every(id => found.has(id)));
    }
  }
}
for (const set of sets) {
  for (const query of new Set([set.title, set.title.replace(/[\s\p{P}]+/gu, "")])) {
    const { topics, pictures } = results(query);
    check("firstTopic", query, topics[0] === set.id);
    check("allMembers", query, set.rows.every(row => pictures.includes(row.item.id)));
  }
}
console.log(JSON.stringify({ subjects: subjects.length, frames: frames.length, stats, failures }, null, 2));
if (failures.length) process.exitCode = 1;
