import ModulePlaceholder from '../components/ModulePlaceholder';

export default function LoginPage() {
  return (
    <ModulePlaceholder
      code="基础支撑"
      title="登录与注册"
      stage="阶段五 · 待开发"
      goal="提供用户注册、登录与角色区分（种植大户 / 农技人员 / 管理员），作为数据归属与权限控制的基础。"
      capabilities={[
        '注册、登录、退出与会话保持',
        '角色区分与路由守卫，接口按角色鉴权',
        '密码哈希存储（bcrypt）与令牌认证',
      ]}
      acceptance={[
        '未登录访问业务接口返回 401',
        '地块与记录按用户归属隔离',
        '角色权限符合《docs/01-需求规格说明.md》第 2 节',
      ]}
      badgeText="阶段五待开发"
      badgeTone="pending"
      note="登录与注册属阶段五待开发：服务端暂无注册 / 登录 / 令牌与角色鉴权接口（users 表尚无写入路由），前端不做假登录，也不预置演示账号。"
    />
  );
}
