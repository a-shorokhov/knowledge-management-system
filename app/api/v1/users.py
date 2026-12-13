from fastapi import APIRouter, Depends
from fastapi.security import OAuth2PasswordRequestForm
from core.depends import get_current_user, require_user_owner
from api.v1.openapi import body_responses, error_responses

from schemas.users import (
    CreateUserRequest,
    UpdateUserRequest,
    UserResponse,
    Token,
)
from services.users import UserService


router = APIRouter(tags=["users"])


@router.post("/auth/register", status_code=201, response_model=UserResponse,
             summary="Зарегистрировать пользователя",
             description="Создаёт пользователя. Уникальны username и email; пароль хешируется Argon2. Токен не выдаётся.",
             responses=body_responses(400))
def create_user(
    raw_user: CreateUserRequest,
    service: UserService = Depends(),
):
    user = service.create_user(raw_user)

    return user

@router.post("/auth/login", response_model=Token,
             summary="Войти и получить JWT",
             description="OAuth2 password flow. Обязательны username/password; необязательный grant_type при наличии должен быть password. Ищет только username.",
             responses=body_responses(401))
def login(
    form_data: OAuth2PasswordRequestForm = Depends(),
    service: UserService = Depends(),
):
    result = service.login(
        form_data.username,
        form_data.password,
    )

    return result

@router.get("/auth/me", response_model=UserResponse,
            summary="Текущий пользователь",
            description="Профиль владельца токена. Токен должен содержать exp, username и user_id.",
            responses=error_responses(401))
def me(current_user: dict = Depends(get_current_user)):
    return current_user

@router.get("/users", response_model=dict[int, UserResponse],
            summary="Список пользователей",
            description="Все пользователи по возрастанию id. Доступен любому аутентифицированному пользователю и содержит email.",
            responses=error_responses(401))
def get_users(
        service: UserService = Depends(),
        current_user: dict = Depends(get_current_user),
):
    return service.get_all_users()


@router.get("/users/{user_id}", response_model=UserResponse,
            summary="Пользователь по id",
            description="Доступен любому аутентифицированному пользователю.",
            responses=error_responses(401, 404))
def get_user_by_id(
    user_id: int,
    service: UserService = Depends(),
    current_user: dict = Depends(get_current_user),
):
    user = service.get_user_by_id(user_id)

    return user


@router.patch("/users/{user_id}", response_model=UserResponse,
              summary="Изменить свой профиль",
              description="Только владелец аккаунта. null игнорируется, пустые email/password не проходят валидацию. 404 USER_NOT_FOUND возможен при гонке после auth; 403 — чужой id, 401 — пользователь уже отсутствует при auth.",
              responses=body_responses(400, 401, 403, 404))
def update_user(
    user_id: int,
    upd_data: UpdateUserRequest,
    service: UserService = Depends(),
    current_user: dict = Depends(require_user_owner),
):
    user = service.edit_user(user_id, upd_data)

    return user


@router.delete("/users/{user_id}",
               summary="Удалить свой аккаунт",
               description="Только владелец аккаунта. Удаление отклоняется, если у пользователя есть модули или файлы. 404 USER_NOT_FOUND возможен при гонке после auth; 403 — чужой id, 401 — пользователь уже отсутствует при auth.",
               responses=error_responses(401, 403, 404, 409))
def delete_user(
    user_id: int,
    service: UserService = Depends(),
    current_user: dict = Depends(require_user_owner),
):
    result = service.delete_user(user_id)

    return result