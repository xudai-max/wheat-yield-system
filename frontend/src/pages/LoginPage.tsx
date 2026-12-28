import ModulePlaceholder from '../components/ModulePlaceholder';

export default function LoginPage() {
  return (
    <ModulePlaceholder
      code="基础支撑"
      title="登录与注册"
      stage="阶段五 · 前端页面"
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
    />
  );
}