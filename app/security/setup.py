import os
import secrets
from config import DATA_DIR, log
from core.database import get_setting
from core.system import write_file_atomic


# 首次设置码：还没设密码时随机生成，写进日志和数据目录。经过反向代理、用自己的域名或从外网打开初始化页面时必须填它，
# 证明操作的人能看到这台服务器——否则端口一旦暴露，陌生人可能抢先设置密码
SETUP = {"code": ""}


def new_setup_code():
    path = os.path.join(DATA_DIR, "setup-code.txt")
    if get_setting("password_hash"):
        SETUP["code"] = ""
        try:
            os.remove(path)
        except OSError:
            pass
        return
    abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"   # 去掉容易看错的 0 O 1 I
    code = "-".join("".join(secrets.choice(abc) for _ in range(4)) for _ in range(2))
    SETUP["code"] = code
    try:
        write_file_atomic(path, (code + "\n").encode())
        os.chmod(path, 0o600)
    except OSError:
        pass
    log.warning("尚未设置密码。首次设置码：%s（经反向代理、用域名或从外网初始化时需要填写；也保存在数据目录的 setup-code.txt）", code)
