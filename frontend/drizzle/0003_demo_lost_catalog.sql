CREATE TABLE campus_demo_lost_records (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('lost','found')),
  location_id TEXT NOT NULL,
  title TEXT NOT NULL,
  details TEXT NOT NULL,
  pin_json TEXT,
  event_date TEXT NOT NULL DEFAULT (date('now','+8 hours'))
);
--> statement-breakpoint
INSERT INTO campus_demo_lost_records (id, kind, location_id, title, details) VALUES
('d0000001-0000-4000-8000-000000000001','lost','c2','白色无线耳机','演示 · 二食堂出口附近'),
('d0000002-0000-4000-8000-000000000001','found','c2','白色保温杯','演示 · 餐厅一楼饮水处'),
('d0000003-0000-4000-8000-000000000001','found','c2','白色充电宝','演示 · 东侧出口外'),
('d0000004-0000-4000-8000-000000000001','lost','c2','白色纸袋','演示 · 餐桌旁'),
('d0000005-0000-4000-8000-000000000001','found','dorm-g2','白色雨伞','演示 · G2 宿舍楼入口附近'),
('d0000006-0000-4000-8000-000000000001','lost','dorm-g2','白色笔袋','演示 · 宿舍门口'),
('d0000007-0000-4000-8000-000000000001','found','jiangxin','白色耳机盒','演示 · 匠心楼南侧入口附近'),
('d0000008-0000-4000-8000-000000000001','found','mingzhi','白色钥匙扣','演示 · 图书馆入口旁'),
('d0000009-0000-4000-8000-000000000001','found','gewu','白色有线耳机','演示 · 格物楼入口旁'),
('d0000010-0000-4000-8000-000000000001','lost','field','黑色书包','演示 · 体育场东侧入口'),
('d0000011-0000-4000-8000-000000000001','found','dorm-g2','书包','演示 · G2 入口旁'),
('d0000012-0000-4000-8000-000000000001','lost','field','深蓝色书包','演示 · 体育场东侧步道'),
('d0000013-0000-4000-8000-000000000001','found','gym','蓝色水杯','演示 · 体育馆门口'),
('d0000014-0000-4000-8000-000000000001','found','c1','红色眼镜盒','演示 · 第一食堂出口');
--> statement-breakpoint
UPDATE campus_demo_lost_records SET pin_json = CASE substr(id, 1, 8)
  WHEN 'd0000001' THEN '{"latitude":34.34850380402596,"longitude":117.36801893316141,"accuracy":null}'
  WHEN 'd0000002' THEN '{"latitude":34.34846266607403,"longitude":117.36797965791465,"accuracy":null}'
  WHEN 'd0000003' THEN '{"latitude":34.34852666054483,"longitude":117.36817617230733,"accuracy":null}'
  WHEN 'd0000010' THEN '{"latitude":34.344926407930174,"longitude":117.36562503911735,"accuracy":null}'
  WHEN 'd0000011' THEN '{"latitude":34.34763230585571,"longitude":117.36401047107466,"accuracy":null}'
  WHEN 'd0000012' THEN '{"latitude":34.344845923099456,"longitude":117.36570716703625,"accuracy":null}'
END;
