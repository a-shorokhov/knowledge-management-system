import { kmsApi as api } from "./baseApi";
const injectedRtkApi = api.injectEndpoints({
  endpoints: (build) => ({
    registerUser: build.mutation<RegisterUserApiResponse, RegisterUserApiArg>({
      query: (queryArg) => ({
        url: `/auth/register`,
        method: "POST",
        body: queryArg.userCreateRequest,
      }),
    }),
    loginUser: build.mutation<LoginUserApiResponse, LoginUserApiArg>({
      query: (queryArg) => ({
        url: `/auth/login`,
        method: "POST",
        body: queryArg.body,
      }),
    }),
    getMe: build.query<GetMeApiResponse, GetMeApiArg>({
      query: () => ({ url: `/auth/me` }),
    }),
    updateUser: build.mutation<UpdateUserApiResponse, UpdateUserApiArg>({
      query: (queryArg) => ({
        url: `/users/${queryArg.userId}`,
        method: "PATCH",
        body: queryArg.userUpdateRequest,
      }),
    }),
    deleteUser: build.mutation<DeleteUserApiResponse, DeleteUserApiArg>({
      query: (queryArg) => ({
        url: `/users/${queryArg.userId}`,
        method: "DELETE",
      }),
    }),
    createModule: build.mutation<CreateModuleApiResponse, CreateModuleApiArg>({
      query: (queryArg) => ({
        url: `/modules`,
        method: "POST",
        body: queryArg.moduleCreateRequest,
      }),
    }),
    listModules: build.query<ListModulesApiResponse, ListModulesApiArg>({
      query: () => ({ url: `/modules` }),
    }),
    getModule: build.query<GetModuleApiResponse, GetModuleApiArg>({
      query: (queryArg) => ({ url: `/modules/${queryArg.moduleId}` }),
    }),
    updateModule: build.mutation<UpdateModuleApiResponse, UpdateModuleApiArg>({
      query: (queryArg) => ({
        url: `/modules/${queryArg.moduleId}`,
        method: "PATCH",
        body: queryArg.moduleUpdateRequest,
      }),
    }),
    deleteModule: build.mutation<DeleteModuleApiResponse, DeleteModuleApiArg>({
      query: (queryArg) => ({
        url: `/modules/${queryArg.moduleId}`,
        method: "DELETE",
      }),
    }),
    createLaunch: build.mutation<CreateLaunchApiResponse, CreateLaunchApiArg>({
      query: (queryArg) => ({
        url: `/modules/${queryArg.moduleId}/launches`,
        method: "POST",
        body: queryArg.launchCreateRequest,
      }),
    }),
    listLaunches: build.query<ListLaunchesApiResponse, ListLaunchesApiArg>({
      query: (queryArg) => ({ url: `/modules/${queryArg.moduleId}/launches` }),
    }),
    getLaunch: build.query<GetLaunchApiResponse, GetLaunchApiArg>({
      query: (queryArg) => ({ url: `/launches/${queryArg.launchId}` }),
    }),
    updateLaunch: build.mutation<UpdateLaunchApiResponse, UpdateLaunchApiArg>({
      query: (queryArg) => ({
        url: `/launches/${queryArg.launchId}`,
        method: "PATCH",
        body: queryArg.launchUpdateRequest,
      }),
    }),
    deleteLaunch: build.mutation<DeleteLaunchApiResponse, DeleteLaunchApiArg>({
      query: (queryArg) => ({
        url: `/launches/${queryArg.launchId}`,
        method: "DELETE",
      }),
    }),
    copyLaunch: build.mutation<CopyLaunchApiResponse, CopyLaunchApiArg>({
      query: (queryArg) => ({
        url: `/launches/${queryArg.launchId}/copy`,
        method: "POST",
        body: queryArg.launchCopyRequest,
      }),
    }),
    getPreviousContext: build.query<
      GetPreviousContextApiResponse,
      GetPreviousContextApiArg
    >({
      query: (queryArg) => ({
        url: `/launches/${queryArg.launchId}/previous-context`,
      }),
    }),
    createSection: build.mutation<
      CreateSectionApiResponse,
      CreateSectionApiArg
    >({
      query: (queryArg) => ({
        url: `/launches/${queryArg.launchId}/sections`,
        method: "POST",
        body: queryArg.sectionCreateRequest,
      }),
    }),
    listSections: build.query<ListSectionsApiResponse, ListSectionsApiArg>({
      query: (queryArg) => ({ url: `/launches/${queryArg.launchId}/sections` }),
    }),
    getSection: build.query<GetSectionApiResponse, GetSectionApiArg>({
      query: (queryArg) => ({ url: `/sections/${queryArg.sectionId}` }),
    }),
    updateSection: build.mutation<
      UpdateSectionApiResponse,
      UpdateSectionApiArg
    >({
      query: (queryArg) => ({
        url: `/sections/${queryArg.sectionId}`,
        method: "PATCH",
        body: queryArg.sectionUpdateRequest,
      }),
    }),
    deleteSection: build.mutation<
      DeleteSectionApiResponse,
      DeleteSectionApiArg
    >({
      query: (queryArg) => ({
        url: `/sections/${queryArg.sectionId}`,
        method: "DELETE",
      }),
    }),
    createMaterial: build.mutation<
      CreateMaterialApiResponse,
      CreateMaterialApiArg
    >({
      query: (queryArg) => ({
        url: `/launches/${queryArg.launchId}/materials`,
        method: "POST",
        body: queryArg.materialCreateRequest,
      }),
    }),
    listMaterials: build.query<ListMaterialsApiResponse, ListMaterialsApiArg>({
      query: (queryArg) => ({
        url: `/launches/${queryArg.launchId}/materials`,
      }),
    }),
    getMaterial: build.query<GetMaterialApiResponse, GetMaterialApiArg>({
      query: (queryArg) => ({ url: `/materials/${queryArg.materialId}` }),
    }),
    updateMaterial: build.mutation<
      UpdateMaterialApiResponse,
      UpdateMaterialApiArg
    >({
      query: (queryArg) => ({
        url: `/materials/${queryArg.materialId}`,
        method: "PATCH",
        body: queryArg.materialUpdateRequest,
      }),
    }),
    deleteMaterial: build.mutation<
      DeleteMaterialApiResponse,
      DeleteMaterialApiArg
    >({
      query: (queryArg) => ({
        url: `/materials/${queryArg.materialId}`,
        method: "DELETE",
      }),
    }),
    copyMaterial: build.mutation<CopyMaterialApiResponse, CopyMaterialApiArg>({
      query: (queryArg) => ({
        url: `/materials/${queryArg.materialId}/copy`,
        method: "POST",
        body: queryArg.materialCopyRequest,
      }),
    }),
    downloadMaterial: build.query<
      DownloadMaterialApiResponse,
      DownloadMaterialApiArg
    >({
      query: (queryArg) => ({
        url: `/materials/${queryArg.materialId}/download`,
      }),
    }),
    createNote: build.mutation<CreateNoteApiResponse, CreateNoteApiArg>({
      query: (queryArg) => ({
        url: `/launches/${queryArg.launchId}/notes`,
        method: "POST",
        body: queryArg.noteCreateRequest,
      }),
    }),
    listNotes: build.query<ListNotesApiResponse, ListNotesApiArg>({
      query: (queryArg) => ({ url: `/launches/${queryArg.launchId}/notes` }),
    }),
    getNote: build.query<GetNoteApiResponse, GetNoteApiArg>({
      query: (queryArg) => ({ url: `/notes/${queryArg.noteId}` }),
    }),
    updateNote: build.mutation<UpdateNoteApiResponse, UpdateNoteApiArg>({
      query: (queryArg) => ({
        url: `/notes/${queryArg.noteId}`,
        method: "PATCH",
        body: queryArg.noteUpdateRequest,
      }),
    }),
    deleteNote: build.mutation<DeleteNoteApiResponse, DeleteNoteApiArg>({
      query: (queryArg) => ({
        url: `/notes/${queryArg.noteId}`,
        method: "DELETE",
      }),
    }),
    reindexFile: build.mutation<ReindexFileApiResponse, ReindexFileApiArg>({
      query: (queryArg) => ({
        url: `/stored-files/${queryArg.fileId}/reindex`,
        method: "POST",
      }),
    }),
    createStoredFile: build.mutation<
      CreateStoredFileApiResponse,
      CreateStoredFileApiArg
    >({
      query: (queryArg) => ({
        url: `/stored-files`,
        method: "POST",
        body: queryArg.storedFileUploadForm,
      }),
    }),
    listStoredFiles: build.query<
      ListStoredFilesApiResponse,
      ListStoredFilesApiArg
    >({
      query: () => ({ url: `/stored-files` }),
    }),
    getStoredFile: build.query<GetStoredFileApiResponse, GetStoredFileApiArg>({
      query: (queryArg) => ({ url: `/stored-files/${queryArg.fileId}` }),
    }),
    deleteStoredFile: build.mutation<
      DeleteStoredFileApiResponse,
      DeleteStoredFileApiArg
    >({
      query: (queryArg) => ({
        url: `/stored-files/${queryArg.fileId}`,
        method: "DELETE",
      }),
    }),
    listStoredFileReferences: build.query<
      ListStoredFileReferencesApiResponse,
      ListStoredFileReferencesApiArg
    >({
      query: (queryArg) => ({
        url: `/stored-files/${queryArg.fileId}/references`,
      }),
    }),
    createStoredFileDeletion: build.mutation<
      CreateStoredFileDeletionApiResponse,
      CreateStoredFileDeletionApiArg
    >({
      query: (queryArg) => ({
        url: `/stored-files/${queryArg.fileId}/deletions`,
        method: "POST",
        body: queryArg.storedFileDeletionRequest,
      }),
    }),
    downloadStoredFile: build.query<
      DownloadStoredFileApiResponse,
      DownloadStoredFileApiArg
    >({
      query: (queryArg) => ({
        url: `/stored-files/${queryArg.fileId}/download`,
      }),
    }),
    getDesignTemplate: build.query<
      GetDesignTemplateApiResponse,
      GetDesignTemplateApiArg
    >({
      query: () => ({ url: `/launch-design/template` }),
    }),
    getLaunchDesign: build.query<
      GetLaunchDesignApiResponse,
      GetLaunchDesignApiArg
    >({
      query: (queryArg) => ({ url: `/launches/${queryArg.launchId}/design` }),
    }),
    replaceLaunchDesign: build.mutation<
      ReplaceLaunchDesignApiResponse,
      ReplaceLaunchDesignApiArg
    >({
      query: (queryArg) => ({
        url: `/launches/${queryArg.launchId}/design`,
        method: "PUT",
        body: queryArg.launchDesignReplaceRequest,
      }),
    }),
    getLaunchReflection: build.query<
      GetLaunchReflectionApiResponse,
      GetLaunchReflectionApiArg
    >({
      query: (queryArg) => ({
        url: `/launches/${queryArg.launchId}/reflection`,
      }),
    }),
    replaceLaunchReflection: build.mutation<
      ReplaceLaunchReflectionApiResponse,
      ReplaceLaunchReflectionApiArg
    >({
      query: (queryArg) => ({
        url: `/launches/${queryArg.launchId}/reflection`,
        method: "PUT",
        body: queryArg.launchReflectionReplaceRequest,
      }),
    }),
    askAi: build.mutation<AskAiApiResponse, AskAiApiArg>({
      query: (queryArg) => ({
        url: `/ai/ask`,
        method: "POST",
        body: queryArg.askRequest,
      }),
    }),
    generateAiRetrospective: build.mutation<
      GenerateAiRetrospectiveApiResponse,
      GenerateAiRetrospectiveApiArg
    >({
      query: (queryArg) => ({
        url: `/launches/${queryArg.launchId}/ai-retrospectives`,
        method: "POST",
        body: queryArg.body,
      }),
    }),
    listAiRetrospectives: build.query<
      ListAiRetrospectivesApiResponse,
      ListAiRetrospectivesApiArg
    >({
      query: (queryArg) => ({
        url: `/launches/${queryArg.launchId}/ai-retrospectives`,
        params: {
          limit: queryArg.limit,
          offset: queryArg.offset,
        },
      }),
    }),
  }),
  overrideExisting: false,
});
export { injectedRtkApi as kmsApi };
export type RegisterUserApiResponse =
  /** status 201 Пользователь создан. */ UserResponse;
export type RegisterUserApiArg = {
  userCreateRequest: UserCreateRequest;
};
export type LoginUserApiResponse = /** status 200 Токен выдан. */ Token;
export type LoginUserApiArg = {
  body: {
    /** Только username, не email; обязателен. */
    username: string;
    /** Обязателен. */
    password: string;
    /** Необязателен; если передан, должен быть ровно password. */
    grant_type?: string | null;
    /** Необязателен; по умолчанию пустая строка. */
    scope?: string;
    /** Необязателен; по умолчанию null. */
    client_id?: string | null;
    /** Необязателен; по умолчанию null. */
    client_secret?: string | null;
  };
};
export type GetMeApiResponse = /** status 200 Профиль. */ UserResponse;
export type GetMeApiArg = void;
export type UpdateUserApiResponse =
  /** status 200 Профиль обновлён. */ UserResponse;
export type UpdateUserApiArg = {
  /** id пользователя */
  userId: number;
  userUpdateRequest: UserUpdateRequest;
};
export type DeleteUserApiResponse =
  /** status 200 Пользователь удалён. */ DeleteMessageResponse;
export type DeleteUserApiArg = {
  /** id пользователя */
  userId: number;
};
export type CreateModuleApiResponse =
  /** status 201 Модуль создан. */ ModuleResponse;
export type CreateModuleApiArg = {
  moduleCreateRequest: ModuleCreateRequest;
};
export type ListModulesApiResponse = /** status 200 Модули. */ ModuleMap;
export type ListModulesApiArg = void;
export type GetModuleApiResponse = /** status 200 Модуль. */ ModuleResponse;
export type GetModuleApiArg = {
  /** id модуля */
  moduleId: number;
};
export type UpdateModuleApiResponse =
  /** status 200 Модуль обновлён. */ ModuleResponse;
export type UpdateModuleApiArg = {
  /** id модуля */
  moduleId: number;
  moduleUpdateRequest: ModuleUpdateRequest;
};
export type DeleteModuleApiResponse =
  /** status 200 Модуль и его содержимое удалены. */ DeleteMessageResponse;
export type DeleteModuleApiArg = {
  /** id модуля */
  moduleId: number;
};
export type CreateLaunchApiResponse =
  /** status 201 Запуск создан. */ LaunchResponse;
export type CreateLaunchApiArg = {
  /** id модуля */
  moduleId: number;
  launchCreateRequest: LaunchCreateRequest;
};
export type ListLaunchesApiResponse = /** status 200 Запуски. */ LaunchMap;
export type ListLaunchesApiArg = {
  /** id модуля */
  moduleId: number;
};
export type GetLaunchApiResponse = /** status 200 Запуск. */ LaunchResponse;
export type GetLaunchApiArg = {
  /** id запуска */
  launchId: number;
};
export type UpdateLaunchApiResponse =
  /** status 200 Запуск обновлён. */ LaunchResponse;
export type UpdateLaunchApiArg = {
  /** id запуска */
  launchId: number;
  launchUpdateRequest: LaunchUpdateRequest;
};
export type DeleteLaunchApiResponse =
  /** status 200 Запуск и его содержимое удалены. */ DeleteMessageResponse;
export type DeleteLaunchApiArg = {
  /** id запуска */
  launchId: number;
};
export type CopyLaunchApiResponse =
  /** status 201 Копия создана. */ LaunchResponse;
export type CopyLaunchApiArg = {
  /** id исходного запуска */
  launchId: number;
  launchCopyRequest: LaunchCopyRequest;
};
export type GetPreviousContextApiResponse =
  /** status 200 Контекст источника. */ PreviousLaunchContextResponse;
export type GetPreviousContextApiArg = {
  /** id запуска-копии */
  launchId: number;
};
export type CreateSectionApiResponse =
  /** status 201 Раздел создан. */ SectionResponse;
export type CreateSectionApiArg = {
  /** id запуска */
  launchId: number;
  sectionCreateRequest: SectionCreateRequest;
};
export type ListSectionsApiResponse = /** status 200 Разделы. */ SectionMap;
export type ListSectionsApiArg = {
  /** id запуска */
  launchId: number;
};
export type GetSectionApiResponse = /** status 200 Раздел. */ SectionResponse;
export type GetSectionApiArg = {
  /** id раздела */
  sectionId: number;
};
export type UpdateSectionApiResponse =
  /** status 200 Раздел обновлён. */ SectionResponse;
export type UpdateSectionApiArg = {
  /** id раздела */
  sectionId: number;
  sectionUpdateRequest: SectionUpdateRequest;
};
export type DeleteSectionApiResponse =
  /** status 200 Раздел и его материалы удалены; связанные заметки сохранены. */ DeleteMessageResponse;
export type DeleteSectionApiArg = {
  /** id раздела */
  sectionId: number;
};
export type CreateMaterialApiResponse =
  /** status 201 Материал создан. */ MaterialResponse;
export type CreateMaterialApiArg = {
  /** id запуска */
  launchId: number;
  materialCreateRequest: MaterialCreateRequest;
};
export type ListMaterialsApiResponse = /** status 200 Материалы. */ MaterialMap;
export type ListMaterialsApiArg = {
  /** id запуска */
  launchId: number;
};
export type GetMaterialApiResponse =
  /** status 200 Материал. */ MaterialResponse;
export type GetMaterialApiArg = {
  /** id материала */
  materialId: number;
};
export type UpdateMaterialApiResponse =
  /** status 200 Материал обновлён. */ MaterialResponse;
export type UpdateMaterialApiArg = {
  /** id материала */
  materialId: number;
  materialUpdateRequest: MaterialUpdateRequest;
};
export type DeleteMaterialApiResponse =
  /** status 200 Материал удалён. */ DeleteMessageResponse;
export type DeleteMaterialApiArg = {
  /** id материала */
  materialId: number;
};
export type CopyMaterialApiResponse =
  /** status 201 Копия создана. */ MaterialResponse;
export type CopyMaterialApiArg = {
  /** id исходного материала */
  materialId: number;
  materialCopyRequest: MaterialCopyRequest;
};
export type DownloadMaterialApiResponse =
  /** status 200 Ссылка на файл. */ DownloadResponse;
export type DownloadMaterialApiArg = {
  /** id материала */
  materialId: number;
};
export type CreateNoteApiResponse =
  /** status 201 Заметка создана. */ NoteResponse;
export type CreateNoteApiArg = {
  /** id запуска */
  launchId: number;
  noteCreateRequest: NoteCreateRequest;
};
export type ListNotesApiResponse = /** status 200 Заметки. */ NoteMap;
export type ListNotesApiArg = {
  /** id запуска */
  launchId: number;
};
export type GetNoteApiResponse = /** status 200 Заметка. */ NoteResponse;
export type GetNoteApiArg = {
  /** id заметки */
  noteId: number;
};
export type UpdateNoteApiResponse =
  /** status 200 Заметка обновлена. */ NoteResponse;
export type UpdateNoteApiArg = {
  /** id заметки */
  noteId: number;
  noteUpdateRequest: NoteUpdateRequest;
};
export type DeleteNoteApiResponse =
  /** status 200 Заметка удалена. */ DeleteMessageResponse;
export type DeleteNoteApiArg = {
  /** id заметки */
  noteId: number;
};
export type ReindexFileApiResponse =
  /** status 202 Состояние сброшено в pending; 202 не гарантирует обработку. */ StoredFileResponse;
export type ReindexFileApiArg = {
  /** id физического файла */
  fileId: number;
};
export type CreateStoredFileApiResponse =
  /** status 201 Файл загружен в библиотеку. */ StoredFileResponse;
export type CreateStoredFileApiArg = {
  storedFileUploadForm: StoredFileUploadForm;
};
export type ListStoredFilesApiResponse = /** status 200 Файлы. */ StoredFileMap;
export type ListStoredFilesApiArg = void;
export type GetStoredFileApiResponse =
  /** status 200 Файл. */ StoredFileResponse;
export type GetStoredFileApiArg = {
  /** id физического файла */
  fileId: number;
};
export type DeleteStoredFileApiResponse =
  /** status 200 Файл удалён. */ DeleteMessageResponse;
export type DeleteStoredFileApiArg = {
  /** id физического файла */
  fileId: number;
};
export type ListStoredFileReferencesApiResponse =
  /** status 200 Ссылающиеся материалы. */ StoredFileReferenceList;
export type ListStoredFileReferencesApiArg = {
  /** id физического файла */
  fileId: number;
};
export type CreateStoredFileDeletionApiResponse =
  /** status 200 Файл и ссылающиеся материалы удалены. */ DeleteMessageResponse;
export type CreateStoredFileDeletionApiArg = {
  /** id физического файла */
  fileId: number;
  storedFileDeletionRequest: StoredFileDeletionRequest;
};
export type DownloadStoredFileApiResponse =
  /** status 200 Ссылка на файл. */ DownloadResponse;
export type DownloadStoredFileApiArg = {
  /** id физического файла */
  fileId: number;
};
export type GetDesignTemplateApiResponse =
  /** status 200 Шаблон формы. */ LaunchDesignTemplateResponse;
export type GetDesignTemplateApiArg = void;
export type GetLaunchDesignApiResponse =
  /** status 200 Форма запуска. */ LaunchDesignResponse;
export type GetLaunchDesignApiArg = {
  /** id запуска */
  launchId: number;
};
export type ReplaceLaunchDesignApiResponse =
  /** status 200 Форма заменена. */ LaunchDesignResponse;
export type ReplaceLaunchDesignApiArg = {
  /** id запуска */
  launchId: number;
  launchDesignReplaceRequest: LaunchDesignReplaceRequest;
};
export type GetLaunchReflectionApiResponse =
  /** status 200 Рефлексия. */ LaunchReflectionResponse;
export type GetLaunchReflectionApiArg = {
  /** id запуска */
  launchId: number;
};
export type ReplaceLaunchReflectionApiResponse =
  /** status 200 Рефлексия заменена. */ LaunchReflectionResponse;
export type ReplaceLaunchReflectionApiArg = {
  /** id запуска */
  launchId: number;
  launchReflectionReplaceRequest: LaunchReflectionReplaceRequest;
};
export type AskAiApiResponse =
  /** status 200 Ответ или no_sources. */ AskResponse;
export type AskAiApiArg = {
  askRequest: AskRequest;
};
export type GenerateAiRetrospectiveApiResponse =
  /** status 201 Отчёт сохранён. */ RetrospectiveResponse;
export type GenerateAiRetrospectiveApiArg = {
  /** id анализируемого запуска */
  launchId: number;
  body: RetrospectiveGenerateRequest | null;
};
export type ListAiRetrospectivesApiResponse =
  /** status 200 История. */ RetrospectiveResponseList;
export type ListAiRetrospectivesApiArg = {
  /** id запуска */
  launchId: number;
  /** Размер страницы. */
  limit?: number;
  /** Смещение. */
  offset?: number;
};
export type UserResponse = {
  id: number;
  username: string;
  email: string;
};
export type ErrorDetail = {
  /** Машиночитаемый код ошибки. */
  ErrorCode: string;
  /** Сообщение для пользователя; может содержать префикс о частично выполненном удалении. */
  ErrorMessage: string;
  /** Поле запроса, к которому относится ошибка. */
  ErrorField: string | null;
  /** Дополнительный контекст, например file_ids или file_id. */
  ErrorContext: {
    [key: string]: any;
  } | null;
};
export type ErrorEnvelope = {
  error: ErrorDetail;
};
export type TransportErrorDetail = {
  detail: string;
};
export type ValidationErrorItem = {
  /** Тип ошибки Pydantic, например missing или string_too_short. */
  type: string;
  loc: (string | number)[];
  msg: string;
  /** Исходное значение. Удаляется для ошибок пароля и ошибок уровня body. */
  input?: any;
  ctx?: {
    [key: string]: any;
  };
  url?: string;
  [key: string]: any;
};
export type ValidationErrorDetail = {
  detail: ValidationErrorItem[];
};
export type UserCreateRequest = {
  username: string;
  email: string;
  /** Минимум 8 символов, хотя бы одна цифра, одна буква и одна заглавная буква. */
  password: string;
};
export type Token = {
  /** JWT для заголовка Authorization: Bearer. */
  access_token: string;
  token_type: string;
};
export type UserUpdateRequest = {
  email?: string | null;
  /** Те же правила, что при регистрации. */
  password?: string | null;
};
export type DeleteMessageResponse = {
  success: true;
  message: string;
};
export type ModuleResponse = {
  id: number;
  owner_id: number;
  title: string;
  description: string;
  created_at: string;
  updated_at: string;
};
export type ModuleCreateRequest = {
  title: string;
  /** Может быть пустой строкой. */
  description: string;
};
export type ModuleMap = {
  [key: string]: ModuleResponse;
};
export type ModuleUpdateRequest = {
  title?: string;
  description?: string;
};
export type LaunchResponse = {
  id: number;
  module_id: number;
  title: string;
  description: string;
  /** Календарный год проведения запуска; четыре цифры, должен совпадать с суффиксом YYYY в semester. Не учебный год. */
  year: number;
  /** Канонический формат spring-YYYY или autumn-YYYY в нижнем регистре; YYYY — четырёхзначный календарный год, совпадающий с year. */
  semester: string;
  status: "draft" | "active" | "completed";
  copied_from_launch_id: number | null;
  starts_on: string | null;
  ends_on: string | null;
  participant_count: number | null;
  changes_summary: string | null;
  changes_reason: string | null;
  created_at: string;
  updated_at: string;
};
export type LaunchCreateRequest = {
  title: string;
  description?: string;
  /** Календарный год проведения запуска; четыре цифры, должен совпадать с суффиксом YYYY в semester. Не учебный год. */
  year: number;
  /** Канонический формат spring-YYYY или autumn-YYYY в нижнем регистре; YYYY — четырёхзначный календарный год, совпадающий с year. */
  semester: string;
  status?: "draft" | "active" | "completed";
  starts_on?: string | null;
  ends_on?: string | null;
  /** Строго целое число; boolean, строка и дробное значение не принимаются. */
  participant_count?: number | null;
  changes_summary?: string | null;
  changes_reason?: string | null;
};
export type LaunchMap = {
  [key: string]: LaunchResponse;
};
export type LaunchUpdateRequest = {
  title?: string;
  description?: string;
  /** Календарный год проведения запуска; четыре цифры, должен совпадать с суффиксом YYYY в semester. Не учебный год. */
  year?: number;
  /** Канонический формат spring-YYYY или autumn-YYYY в нижнем регистре; YYYY — четырёхзначный календарный год, совпадающий с year. */
  semester?: string;
  status?: "draft" | "active" | "completed";
  starts_on?: string | null;
  ends_on?: string | null;
  /** Строго целое число; boolean, строка и дробное значение не принимаются. */
  participant_count?: number | null;
  changes_summary?: string | null;
  changes_reason?: string | null;
};
export type LaunchCopyRequest = {
  title: string;
  description?: string;
  /** Календарный год проведения запуска; четыре цифры, должен совпадать с суффиксом YYYY в semester. Не учебный год. */
  year: number;
  /** Канонический формат spring-YYYY или autumn-YYYY в нижнем регистре; YYYY — четырёхзначный календарный год, совпадающий с year. */
  semester: string;
  status?: "draft" | "active" | "completed";
  starts_on?: string | null;
  ends_on?: string | null;
  /** Строго целое число; boolean, строка и дробное значение не принимаются. */
  participant_count?: number | null;
  changes_summary?: string | null;
  changes_reason?: string | null;
  /** Необязательный выбор материалов исходного запуска для копирования. Не передан — копируются все материалы исходного запуска, кроме kind=feedback. Передан — копируются ровно указанные материалы; пустой массив означает ни одного. Каждый id должен принадлежать исходному запуску и не иметь kind=feedback; выбор feedback отклоняется с MATERIAL_NOT_COPYABLE. */
  material_ids?: number[];
};
export type DesignPassport = {
  category?: string;
  module_type?: "project" | "non_project" | "mixed";
  annotation?: string;
  target_audience?: string;
  duration_weeks?: number;
  duration_academic_hours?: number;
  delivery_format?: "offline" | "online" | "mixed";
  language?: string;
  planned_capacity?: number;
};
export type EducationalConcept = {
  relevance?: string;
  goal?: string;
  learning_outcomes?: string[];
  prerequisites?: string;
  success_criteria?: string;
};
export type ProjectStage = {
  position?: number;
  student_activity?: string;
  intermediate_result?: string;
};
export type DesignProject = {
  task?: string;
  context?: string;
  partner?: string | null;
  expected_output?: string;
  work_format?: "individual" | "team" | "mixed";
  stages?: ProjectStage[];
};
export type LaunchDesignData = {
  passport?: DesignPassport;
  educational_concept?: EducationalConcept;
  project?: DesignProject;
};
export type LaunchDesignResponse = {
  launch_id: number;
  template_version: 1;
  data: LaunchDesignData;
  created_at: string | null;
  updated_at: string | null;
};
export type NoteResponse = {
  id: number;
  launch_id: number;
  material_id: number | null;
  section_id: number | null;
  author_id: number;
  title: string;
  content: string;
  problem_or_practice: string | null;
  proposed_solution: string | null;
  priority: "low" | "medium" | "high";
  status: "open" | "in_progress" | "done";
  created_at: string;
  updated_at: string;
};
export type LaunchReflectionResponse = {
  launch_id: number;
  what_went_well: string | null;
  recurring_problems: string | null;
  materials_to_update: string | null;
  decisions_to_keep: string | null;
  created_at: string | null;
  updated_at: string | null;
};
export type PreviousLaunchContextResponse = {
  source_launch: LaunchResponse | null;
  design: LaunchDesignResponse | null;
  notes: {
    [key: string]: NoteResponse;
  };
  reflection: LaunchReflectionResponse | null;
};
export type SectionResponse = {
  id: number;
  launch_id: number;
  title: string;
  description: string | null;
  position: number;
};
export type SectionCreateRequest = {
  title: string;
  description?: string | null;
  position?: number;
};
export type SectionMap = {
  [key: string]: SectionResponse;
};
export type SectionUpdateRequest = {
  title?: string;
  description?: string | null;
  position?: number;
};
export type StoredFileSummary = {
  id: number;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
};
export type MaterialResponse = {
  id: number;
  launch_id: number;
  section_id: number | null;
  stored_file_id: number;
  file: StoredFileSummary;
  title: string;
  description: string | null;
  kind:
    "plan" | "presentation" | "assignment" | "reading" | "feedback" | "other";
  position: number;
  copied_from_material_id: number | null;
  created_at: string;
  updated_at: string;
};
export type MaterialCreateRequest = {
  /** Существующий физический файл из библиотеки пользователя, на который ссылается материал; файл не загружается повторно; файл с deletion_pending отклоняется 409 FILE_DELETION_PENDING. */
  stored_file_id: number;
  title: string;
  description?: string | null;
  /** Раздел этого запуска; если задан, должен принадлежать запуску создания материала. */
  section_id?: number | null;
  /** Вид материала — plan (тематический план), presentation (презентация), assignment (задание), reading (материал для чтения), feedback (обратная связь) или other (прочее). */
  kind?:
    "plan" | "presentation" | "assignment" | "reading" | "feedback" | "other";
  position?: number;
};
export type MaterialMap = {
  [key: string]: MaterialResponse;
};
export type MaterialUpdateRequest = {
  title?: string;
  description?: string | null;
  section_id?: number | null;
  kind?:
    "plan" | "presentation" | "assignment" | "reading" | "feedback" | "other";
  position?: number;
  /** Новый физический файл из библиотеки пользователя; передача поля переключает материал на этот файл, null запрещён; файл с deletion_pending отклоняется 409 FILE_DELETION_PENDING. */
  stored_file_id?: number;
};
export type MaterialCopyRequest = {
  launch_id: number;
  section_id?: number | null;
  position?: number;
};
export type DownloadResponse = {
  /** Presigned URL S3. */
  url: string;
  /** Время жизни ссылки в секундах; всегда 3600. */
  expires_in: number;
};
export type NoteCreateRequest = {
  title: string;
  content: string;
  problem_or_practice?: string | null;
  proposed_solution?: string | null;
  priority?: "low" | "medium" | "high";
  status?: "open" | "in_progress" | "done";
  material_id?: number | null;
  section_id?: number | null;
};
export type NoteMap = {
  [key: string]: NoteResponse;
};
export type NoteUpdateRequest = {
  title?: string;
  content?: string;
  problem_or_practice?: string | null;
  proposed_solution?: string | null;
  priority?: "low" | "medium" | "high";
  status?: "open" | "in_progress" | "done";
  material_id?: number | null;
  section_id?: number | null;
};
export type StoredFileResponse = {
  id: number;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  /** Число различных запусков, материалы которых ссылаются на этот файл; счётчик «используется» в библиотеке. */
  usage_count: number;
  uploaded_by_id: number;
  deletion_pending: boolean;
  /** pending может остаться навсегда, если AI_ENABLED=false или у файла нет material reference; ready/failed выставляет worker. */
  indexing_status: "pending" | "processing" | "ready" | "failed";
  /** Код ошибки индексации: INDEX_* или AI_*; полный набор — в docs/api-contract.md, раздел 6.3. */
  indexing_error_code: string | null;
  indexed_at: string | null;
  created_at: string;
};
export type StoredFileUploadForm = {
  /** Физический файл; обязателен, максимальный размер 25 МБ. */
  file: Blob;
};
export type StoredFileMap = {
  [key: string]: StoredFileResponse;
};
export type StoredFileReference = {
  module_id: number;
  module_title: string;
  launch_id: number;
  launch_title: string;
  material_id: number;
  material_title: string;
};
export type StoredFileReferenceList = StoredFileReference[];
export type StoredFileDeletionRequest = {
  /** Обязательное подтверждение каскадного удаления; допустимо только значение true. */
  include_referencing_materials: true;
};
export type LaunchDesignTemplateResponse = {
  template_version: 1;
  description: string;
  /** JSON Schema модели LaunchDesignData, сгенерированная Pydantic. */
  data_schema: {
    [key: string]: any;
  };
};
export type LaunchDesignReplaceRequest = {
  /** Поддерживается только 1; значение проверяется строго. */
  template_version?: 1;
  data?: LaunchDesignData;
};
export type LaunchReflectionReplaceRequest = {
  what_went_well?: string | null;
  recurring_problems?: string | null;
  materials_to_update?: string | null;
  decisions_to_keep?: string | null;
};
export type SourceResponse = {
  /** S1..S5. */
  source_id: string;
  material_id: number;
  launch_id: number;
  title: string;
  page_number: number | null;
  slide_number: number | null;
  sheet_name: string | null;
  cell_range: string | null;
  chunk_index: number;
  /** Относительный путь /materials/{material_id}/download. */
  download_path: string;
  excerpt: string;
};
export type AskResponse = {
  status: "ok" | "no_sources";
  answer: string;
  sources: SourceResponse[];
};
export type AskRequest = {
  module_id: number;
  launch_id?: number | null;
  /** Нормализованный ввод клиента: уже обрезанная строка 1–2000 без пробелов по краям. Wire: сервер дополнительно применяет strip и проверяет 1–2000 после него; untrimmed-значение в пределах лимита сервер может принять, но этот контракт требует нормализованный ввод. */
  question: string;
};
export type RetrospectiveResponse = {
  id: number;
  launch_id: number;
  compared_to_launch_id: number | null;
  generated_by_id: number;
  /** Markdown с четырьмя заголовками и блоком источников. */
  content: string;
  created_at: string;
};
export type RetrospectiveGenerateRequest = {
  /** Строго целое число; запуск того же модуля. */
  compared_to_launch_id?: number | null;
};
export type RetrospectiveResponseList = RetrospectiveResponse[];
export const {
  useRegisterUserMutation,
  useLoginUserMutation,
  useGetMeQuery,
  useUpdateUserMutation,
  useDeleteUserMutation,
  useCreateModuleMutation,
  useListModulesQuery,
  useGetModuleQuery,
  useUpdateModuleMutation,
  useDeleteModuleMutation,
  useCreateLaunchMutation,
  useListLaunchesQuery,
  useGetLaunchQuery,
  useUpdateLaunchMutation,
  useDeleteLaunchMutation,
  useCopyLaunchMutation,
  useGetPreviousContextQuery,
  useCreateSectionMutation,
  useListSectionsQuery,
  useGetSectionQuery,
  useUpdateSectionMutation,
  useDeleteSectionMutation,
  useCreateMaterialMutation,
  useListMaterialsQuery,
  useGetMaterialQuery,
  useUpdateMaterialMutation,
  useDeleteMaterialMutation,
  useCopyMaterialMutation,
  useDownloadMaterialQuery,
  useCreateNoteMutation,
  useListNotesQuery,
  useGetNoteQuery,
  useUpdateNoteMutation,
  useDeleteNoteMutation,
  useReindexFileMutation,
  useCreateStoredFileMutation,
  useListStoredFilesQuery,
  useGetStoredFileQuery,
  useDeleteStoredFileMutation,
  useListStoredFileReferencesQuery,
  useCreateStoredFileDeletionMutation,
  useDownloadStoredFileQuery,
  useGetDesignTemplateQuery,
  useGetLaunchDesignQuery,
  useReplaceLaunchDesignMutation,
  useGetLaunchReflectionQuery,
  useReplaceLaunchReflectionMutation,
  useAskAiMutation,
  useGenerateAiRetrospectiveMutation,
  useListAiRetrospectivesQuery,
} = injectedRtkApi;
