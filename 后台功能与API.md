# 校园助手后台操作和接口

本地学生端为 http://127.0.0.1:4341/，管理后台为 http://127.0.0.1:4342/。两端共用 SQLite 和校园登录。管理接口需要已通过的管理员账号。写入接口用 POST 和 JSON，由后台转发到学生端运行的服务。

联调包解压后，安装 Node.js 24，双击「启动本地联调.cmd」。启动时从 demo/campus-demo.sqlite 初始化一份工作库，后续两端共用工作库。演示管理员为 9900000102，密码为 CampusAdmin26!。演示学生为 9900000101，密码为 CampusDemo26!。同一个浏览器的不同端口共享登录，模拟两个角色时可使用两个独立浏览器会话。

## 在后台修改保管点

1. 进入「保管点管理」，选择点位或点「新增保管点」。
2. 修改名称、导航终点、详细地址、开放时间或收件状态。楼栋接入口由「导航终点」决定，楼层和房间写在详细地址。
3. 点「保存保管点」。学生端重新打开「失物保管点」或拾获登记，就会加载最新目录。失物列表、个人中心认领和领取记录也会按保管点编号读取当前地点。
4. 暂停收件后，点位退出新登记的候选列表和最近点推荐。若已有实物需要换点，工作人员先完成搬移，再到「全部登记 → 编辑 → 当前贵重物品保管点」更新那一件。原认领申请会显示新地点。

## 已有和新增的联动

| 前端场景 | 后台如何处理 | 接口 |
| --- | --- | --- |
| 保管点目录、拾获登记和领物路线 | 新增、修改、开放、暂停，分别设置文字地址和路线终点 | 前台 GET /api/pickup-points；后台 GET /api/admin/points、POST /api/admin/points、POST /api/admin/points/{id} |
| 新拾物自动分级 | 「招领规则」修改金额门槛和附加重要物品关键词 | 前台 GET /api/pickup-points；后台 POST /api/admin/policy |
| 失物、拾物及错误地点、保管点 | 「全部登记」按编号查询，修改标题、地点和说明，可转移保管点；现有认领处理后可更正分级 | 前台 GET/POST /api/records、GET /api/records?board=1；后台 GET /api/admin/ledger、POST /api/admin/records/{id} |
| 报修与进度查询 | 「报修处理」筛选和填写待受理、处理中、已完成、已退回；进度和处理说明同步给报修人 | 前台 GET/POST /api/records；后台 GET /api/admin/ledger?kind=repair、POST /api/admin/records/{id} |
| 账号注册、审核、停用与恢复 | 「身份审核」处理申请，「校园账号」按姓名或校园号查询、停用或恢复 | POST /api/account/register、POST /api/account/login、GET /api/account/session、POST /api/account/review/{id}；后台 GET /api/admin/members、POST /api/admin/members/{id} |
| 认领核验、现场交付、领错归还 | 「认领核验」比对信息、通过或退回、现场交付；「领取与申诉」通知归还并在收回实物后确认 | GET/POST /api/account/claims、POST /api/account/claim-review/{id}、POST /api/account/pickup、GET /api/account/pickups、POST /api/account/pickup-appeals、GET /api/account/pickup-review、POST /api/account/pickup-appeal-review/{id} |
| 统计与操作追踪 | 「每日台账」看登记和交付，「操作记录」查配置、记录更正和账号操作 | GET /api/admin/ledger、GET /api/admin/changes |
| 寻物线索推荐 | 从同一台账读待领取的拾获记录，地点和标题更正后候选随查询更新 | GET /api/agent-matches、GET /api/tracker/registry |
| AI 对话、计划建议 | 使用服务端可选模型配置。模型凭据由部署者管理 | GET/POST /api/agent、POST /api/study-plan、POST /api/coach-plan |
| 学校统一身份认证 | 已预留能力说明。接入需学校提供身份系统及权限 | GET /api/identity-options |

## 新接口字段

- 保管点写入使用 routeId（可导航校园地点编号）、desk、address、hours、type（teaching、dorm、service）、status（planned、open、paused）和 revision。新增时版本为 0。默认拟设点已有固定编号，编辑时沿用同一编号。
- 规则写入使用 reviewValue（整数元）、extraKeywords（字符串数组）和 revision。基础的重要品类规则始终生效。新规则用于之后的登记。
- 登记更正使用 title、details、locationId、revision 和 reason。拾获可选传 pickupPolicy 和 pointId。报修另传 status（submitted、in_progress、resolved、rejected）和 staffNote。操作原因只在后台显示。
- 账号维护传 action（suspend 或 restore）和 reason。停用会注销该账号已有会话。
- 版本不一致时返回 HTTP 409。后台提示刷新后重新核对。暂停的保管点可用于查看原记录，禁止新登记指定该点。

## 前端数据边界

个人课表、任务、专注计时和对话历史仍保存在学生设备。后续如需同步，应走个人账号和个人数据接口。学校统一课表需由学校提供教务数据。三维建筑、道路、GPS 校准基准属于项目地图数据，保管点可引用已有地点作为导航终点。跨楼层精确导航需要新的楼内动线数据。GitHub Pages 评审页是浏览器模拟，正式后台和 SQLite 联动请用本地双端。
