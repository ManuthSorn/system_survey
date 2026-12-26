'use client';

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type LanguageCode = 'en' | 'km' | 'zh' | 'ko' | 'ja' | 'fr';

export interface LanguageOption {
  code: LanguageCode;
  name: string;
  nativeName: string;
}

export const LANGUAGES: LanguageOption[] = [
  { code: 'en', name: 'English', nativeName: 'English' },
  { code: 'km', name: 'Khmer', nativeName: 'ភាសាខ្មែរ (Khmer)' },
  { code: 'zh', name: 'Chinese', nativeName: '中文 (Chinese)' },
  { code: 'ko', name: 'Korean', nativeName: '한국어 (Korean)' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語 (Japanese)' },
  { code: 'fr', name: 'French', nativeName: 'Français' },
];

export const DEFAULT_LANGUAGE: LanguageCode = 'en';
const STORAGE_KEY = 'surveysystem_lang';

const en = {
  // Common & Nav
  'app.name': 'SurveySystem',
  'app.subtitle': 'Admin & Questionnaire Studio',
  'nav.projects': 'Projects',
  'nav.users': 'Users',
  'nav.auditLogs': 'Audit Logs',
  'nav.signOut': 'Sign out',
  'common.loadingWorkspace': 'Loading workspace...',
  'common.loading': 'Loading...',
  'common.cancel': 'Cancel',
  'common.create': 'Create',
  'common.creating': 'Creating...',
  'common.delete': 'Delete',
  'common.deleting': 'Deleting...',
  'common.save': 'Save',
  'common.language': 'Language',
  'common.previous': 'Previous',
  'common.next': 'Next',
  'common.yes': 'Yes',
  'common.no': 'No',
  'common.noDescription': 'No description',

  // Login
  'login.email': 'Email',
  'login.password': 'Password',
  'login.signIn': 'Sign in',
  'login.signingIn': 'Signing in...',
  'login.demoAccounts': 'Seeded Demo Accounts',

  // Projects
  'projects.title': 'Projects',
  'projects.subtitle': 'Organize questionnaires, team permissions, and collected survey responses.',
  'projects.newProject': 'New Project',
  'projects.searchPlaceholder': 'Search projects...',
  'projects.allStatuses': 'All Statuses',
  'projects.active': 'Active',
  'projects.archived': 'Archived',
  'projects.loading': 'Loading projects...',
  'projects.noneFound': 'No projects found.',
  'projects.questionnairesCount': '{count} questionnaires',
  'projects.responsesCount': '{count} responses',
  'projects.createTitle': 'Create Project',
  'projects.nameLabel': 'Project Name',
  'projects.descriptionLabel': 'Description',
  'projects.deleteConfirm': 'Delete project "{name}" permanently? All questionnaires, links, and collected responses in this project will be deleted.',
  'projects.backToProjects': 'Back to Projects',
  'projects.archive': 'Archive',
  'projects.unarchive': 'Unarchive',
  'projects.deleteProject': 'Delete Project',
  'projects.teamTitle': 'Project Team',

  // Questionnaires
  'questionnaires.title': 'Questionnaires',
  'questionnaires.newQuestionnaire': 'New Questionnaire',
  'questionnaires.empty': 'No questionnaires yet. Create one to start designing questions.',
  'questionnaires.openForm': 'Open Form',
  'questionnaires.openStudio': 'Open Studio',
  'questionnaires.delete': 'Delete',
  'questionnaires.deleteConfirm': 'Delete questionnaire "{title}" permanently? All versions, links, and collected responses will be removed.',
  'questionnaires.backToProject': 'Back to Project',
  'questionnaires.deleteQuestionnaire': 'Delete Questionnaire',
  'questionnaires.modalTitle': 'New Questionnaire',
  'questionnaires.titleLabel': 'Title',

  // Studio tabs & builder
  'studio.tab.builder': 'Builder',
  'studio.tab.distribution': 'Distribution',
  'studio.tab.quotas': 'Quotas',
  'studio.tab.responses': 'Responses & Export',
  'studio.tab.analytics': 'Sample & Pageviews',
  'builder.addSection': 'Add Section',
  'builder.livePreview': 'Live Preview',
  'builder.backToEditor': 'Back to Editor',
  'builder.saveDraft': 'Save Draft*',
  'builder.saved': 'Saved',
  'builder.saving': 'Saving...',
  'builder.publish': 'Publish',
  'builder.languagesTitle': 'Survey Languages',
  'builder.editingLanguage': 'Editing Language',
  'builder.defaultText': 'Default (English)',

  // Admin
  'admin.usersTitle': 'User Management',
  'admin.usersSubtitle': 'Super Admin control over user accounts and roles.',
  'admin.addUser': 'Add User',
  'admin.auditTitle': 'Audit Logs',
  'admin.auditSubtitle': 'Immutable record of administrative actions.',

  // Public survey / Respondent UI
  'survey.loading': 'Loading survey...',
  'survey.previewBanner': 'Live Preview Mode — responses submitted here are not saved to the database.',
  'survey.sectionProgress': 'Section {current} of {total}: {title}',
  'survey.submit': 'Submit Survey',
  'survey.submitting': 'Submitting...',
  'survey.recorded': 'Response Recorded',
  'survey.continue': 'Continue',
  'survey.restartPreview': 'Restart Preview',
  'survey.noSections': 'No sections defined yet.',
  'survey.protectedTitle': 'Protected Survey',
  'survey.protectedDesc': 'Enter the access code provided to you.',
  'survey.accessCodePlaceholder': 'Access code',
  'survey.unavailable': 'Survey Unavailable',
  'survey.alreadySubmitted': 'Already Submitted',
  'survey.alreadySubmittedDesc': 'This survey only accepts one response per device, and your response has already been recorded.',
  'survey.selectOption': 'Select an option...',
  'survey.yourAnswer': 'Your answer',
  'survey.detailedAnswer': 'Write your detailed answer...',
  'survey.otherOption': 'Other (please specify)',
  'survey.specifyPlaceholder': 'Please specify...',
  'survey.uploadPrompt': 'Click to upload Photo, Video, or File',
  'survey.uploading': 'Uploading...',
  'survey.uploadHint': 'Up to {maxFiles} file(s), max {maxMb} MB each',
  'survey.testModeBanner': 'Test Mode — Responses are recorded as test data and do not affect Production quotas.',
  'survey.scoreTitle': 'Total Score',
  'survey.passingScore': 'Passing Score: {score}',
  'survey.passed': 'PASS',
  'survey.failed': 'NOT PASS',
  'survey.softWarningTitle': 'Warning — you can still continue',
  'survey.continueAnyway': 'Continue anyway',
};

type TranslationKey = keyof typeof en;
type Dictionary = Partial<Record<TranslationKey, string>>;

const km: Dictionary = {
  'app.name': 'SurveySystem',
  'app.subtitle': 'ផ្ទាំងគ្រប់គ្រង និងបង្កើតកម្រងសំណួរ',
  'nav.projects': 'គម្រោង',
  'nav.users': 'អ្នកប្រើប្រាស់',
  'nav.auditLogs': 'កំណត់ត្រាសកម្មភាព',
  'nav.signOut': 'ចាកចេញ',
  'common.loadingWorkspace': 'កំពុងផ្ទុកប្រព័ន្ធ...',
  'common.loading': 'កំពុងផ្ទុក...',
  'common.cancel': 'បោះបង់',
  'common.create': 'បង្កើត',
  'common.creating': 'កំពុងបង្កើត...',
  'common.delete': 'លុប',
  'common.deleting': 'កំពុងលុប...',
  'common.save': 'រក្សាទុក',
  'common.language': 'ភាសា',
  'common.previous': 'ថយក្រោយ',
  'common.next': 'បន្ទាប់',
  'common.yes': 'បាទ / ចាស',
  'common.no': 'ទេ',
  'common.noDescription': 'គ្មានការពិពណ៌នា',

  'login.email': 'អ៊ីមែល',
  'login.password': 'ពាក្យសម្ងាត់',
  'login.signIn': 'ចូលប្រើប្រាស់',
  'login.signingIn': 'កំពុងចូល...',
  'login.demoAccounts': 'គណនីសាកល្បង',

  'projects.title': 'គម្រោងទាំងអស់',
  'projects.subtitle': 'រៀបចំកម្រងសំណួរ សិទ្ធិក្រុមការងារ និងទិន្នន័យចម្លើយដែលបានប្រមូល។',
  'projects.newProject': 'បង្កើតគម្រោងថ្មី',
  'projects.searchPlaceholder': 'ស្វែងរកគម្រោង...',
  'projects.allStatuses': 'ស្ថានភាពទាំងអស់',
  'projects.active': 'កំពុងដំណើរការ',
  'projects.archived': 'បានទុកក្នុងប័ណ្ណសារ',
  'projects.loading': 'កំពុងផ្ទុកគម្រោង...',
  'projects.noneFound': 'រកមិនឃើញគម្រោងទេ។',
  'projects.questionnairesCount': 'កម្រងសំណួរ {count}',
  'projects.responsesCount': 'ចម្លើយ {count}',
  'projects.createTitle': 'បង្កើតគម្រោង',
  'projects.nameLabel': 'ឈ្មោះគម្រោង',
  'projects.descriptionLabel': 'ការពិពណ៌នា',
  'projects.deleteConfirm': 'តើអ្នកពិតជាចង់លុបគម្រោង "{name}" ជាអចិន្ត្រៃយ៍មែនទេ? កម្រងសំណួរ តំណភ្ជាប់ និងចម្លើយទាំងអស់ក្នុងគម្រោងនេះនឹងត្រូវលុបចោល។',
  'projects.backToProjects': 'ត្រឡប់ទៅគម្រោង',
  'projects.archive': 'ទុកក្នុងប័ណ្ណសារ',
  'projects.unarchive': 'ដកចេញពីប័ណ្ណសារ',
  'projects.deleteProject': 'លុបគម្រោង',
  'projects.teamTitle': 'ក្រុមការងារគម្រោង',

  'questionnaires.title': 'កម្រងសំណួរ',
  'questionnaires.newQuestionnaire': 'កម្រងសំណួរថ្មី',
  'questionnaires.empty': 'មិនទាន់មានកម្រងសំណួរទេ។ សូមបង្កើតមួយដើម្បីចាប់ផ្តើម។',
  'questionnaires.openForm': 'បើកទម្រង់',
  'questionnaires.openStudio': 'បើកកម្មវិធីកែសម្រួល',
  'questionnaires.delete': 'លុប',
  'questionnaires.deleteConfirm': 'តើអ្នកពិតជាចង់លុបកម្រងសំណួរ "{title}" ជាអចិន្ត្រៃយ៍មែនទេ? កំណែ តំណភ្ជាប់ និងចម្លើយទាំងអស់នឹងត្រូវលុបចោល។',
  'questionnaires.backToProject': 'ត្រឡប់ទៅគម្រោង',
  'questionnaires.deleteQuestionnaire': 'លុបកម្រងសំណួរ',
  'questionnaires.modalTitle': 'កម្រងសំណួរថ្មី',
  'questionnaires.titleLabel': 'ចំណងជើង',

  'studio.tab.builder': 'រចនាសំណួរ',
  'studio.tab.distribution': 'ចែកចាយតំណ',
  'studio.tab.quotas': 'កូតា',
  'studio.tab.responses': 'ចម្លើយ និងនាំចេញ',
  'studio.tab.analytics': 'ស្ថិតិ និងការចូលមើល',
  'builder.addSection': 'បន្ថែមផ្នែក',
  'builder.livePreview': 'មើលសាកល្បង',
  'builder.backToEditor': 'ត្រឡប់ទៅកែសម្រួល',
  'builder.saveDraft': 'រក្សាទុកព្រាង*',
  'builder.saved': 'បានរក្សាទុក',
  'builder.saving': 'កំពុងរក្សាទុក...',
  'builder.publish': 'បោះពុម្ពផ្សាយ',
  'builder.languagesTitle': 'ភាសាសម្រាប់កម្រងសំណួរ',
  'builder.editingLanguage': 'កំពុងកែសម្រួលភាសា',
  'builder.defaultText': 'លំនាំដើម (អង់គ្លេស)',

  'admin.usersTitle': 'គ្រប់គ្រងអ្នកប្រើប្រាស់',
  'admin.usersSubtitle': 'ការគ្រប់គ្រងគណនី និងតួនាទីដោយ Super Admin។',
  'admin.addUser': 'បន្ថែមអ្នកប្រើ',
  'admin.auditTitle': 'កំណត់ត្រាសកម្មភាព',
  'admin.auditSubtitle': 'កំណត់ត្រាសកម្មភាពគ្រប់គ្រងប្រព័ន្ធ។',

  'survey.loading': 'កំពុងផ្ទុកកម្រងសំណួរ...',
  'survey.previewBanner': 'របៀបមើលសាកល្បង — ចម្លើយនៅទីនេះមិនត្រូវបានរក្សាទុកក្នុងប្រព័ន្ធទេ។',
  'survey.sectionProgress': 'ផ្នែកទី {current} នៃ {total}: {title}',
  'survey.submit': 'ដាក់ស្នើកម្រងសំណួរ',
  'survey.submitting': 'កំពុងដាក់ស្នើ...',
  'survey.recorded': 'បានកត់ត្រាចម្លើយរួចរាល់',
  'survey.continue': 'បន្ត',
  'survey.restartPreview': 'ចាប់ផ្តើមមើលសាកល្បងម្តងទៀត',
  'survey.noSections': 'មិនទាន់មានផ្នែកសំណួរទេ។',
  'survey.protectedTitle': 'កម្រងសំណួរត្រូវបានការពារ',
  'survey.protectedDesc': 'សូមបញ្ចូលលេខកូដចូលប្រើប្រាស់។',
  'survey.accessCodePlaceholder': 'លេខកូដចូលប្រើ',
  'survey.unavailable': 'មិនអាចចូលប្រើកម្រងសំណួរបានទេ',
  'survey.alreadySubmitted': 'បានដាក់ស្នើរួចហើយ',
  'survey.alreadySubmittedDesc': 'កម្រងសំណួរនេះអនុញ្ញាតឱ្យឆ្លើយបានតែម្តងក្នុងមួយឧបករណ៍ប៉ុណ្ណោះ។',
  'survey.selectOption': 'សូមជ្រើសរើសជម្រើស...',
  'survey.yourAnswer': 'ចម្លើយរបស់អ្នក',
  'survey.detailedAnswer': 'សរសេរចម្លើយលម្អិតរបស់អ្នក...',
  'survey.otherOption': 'ផ្សេងៗ (សូមបញ្ជាក់)',
  'survey.specifyPlaceholder': 'សូមបញ្ជាក់...',
  'survey.uploadPrompt': 'ចុចដើម្បីបង្ហោះរូបភាព វីដេអូ ឬឯកសារ',
  'survey.uploading': 'កំពុងបង្ហោះ...',
  'survey.uploadHint': 'អតិបរមា {maxFiles} ឯកសារ, ទំហំអតិបរមា {maxMb} MB ក្នុងមួយឯកសារ',
  'survey.testModeBanner': 'របៀបសាកល្បង (Test Mode) — ចម្លើយត្រូវបានកត់ត្រាជាទិន្នន័យសាកល្បង ហើយមិនប៉ះពាល់ដល់កូតាផលិតកម្មទេ។',
  'survey.scoreTitle': 'ពិន្ទុសរុប',
  'survey.passingScore': 'ពិន្ទុជាប់: {score}',
  'survey.passed': 'ជាប់ (PASS)',
  'survey.failed': 'ធ្លាក់ (NOT PASS)',
  'survey.softWarningTitle': 'ការព្រមាន — អ្នកអាចបន្តបាន',
  'survey.continueAnyway': 'បន្តទៅមុខទៀត',
};

const zh: Dictionary = {
  'app.name': 'SurveySystem',
  'app.subtitle': '管理与问卷设计工作室',
  'nav.projects': '项目',
  'nav.users': '用户管理',
  'nav.auditLogs': '审计日志',
  'nav.signOut': '退出登录',
  'common.loadingWorkspace': '正在加载工作区...',
  'common.loading': '加载中...',
  'common.cancel': '取消',
  'common.create': '创建',
  'common.creating': '创建中...',
  'common.delete': '删除',
  'common.deleting': '删除中...',
  'common.save': '保存',
  'common.language': '语言',
  'common.previous': '上一步',
  'common.next': '下一步',
  'common.yes': '是',
  'common.no': '否',
  'common.noDescription': '暂无描述',

  'login.email': '邮箱',
  'login.password': '密码',
  'login.signIn': '登录',
  'login.signingIn': '登录中...',
  'login.demoAccounts': '演示账号',

  'projects.title': '项目列表',
  'projects.subtitle': '管理问卷、团队权限以及收集到的调查回复。',
  'projects.newProject': '新建项目',
  'projects.searchPlaceholder': '搜索项目...',
  'projects.allStatuses': '全部状态',
  'projects.active': '进行中',
  'projects.archived': '已归档',
  'projects.loading': '正在加载项目...',
  'projects.noneFound': '未找到项目。',
  'projects.questionnairesCount': '{count} 份问卷',
  'projects.responsesCount': '{count} 条回复',
  'projects.createTitle': '创建项目',
  'projects.nameLabel': '项目名称',
  'projects.descriptionLabel': '描述',
  'projects.deleteConfirm': '确定要永久删除项目“{name}”吗？该项目下的所有问卷、链接及已收集的回复都将被删除。',
  'projects.backToProjects': '返回项目列表',
  'projects.archive': '归档',
  'projects.unarchive': '取消归档',
  'projects.deleteProject': '删除项目',
  'projects.teamTitle': '项目团队',

  'questionnaires.title': '问卷列表',
  'questionnaires.newQuestionnaire': '新建问卷',
  'questionnaires.empty': '暂无问卷，请创建一个开始设计问题。',
  'questionnaires.openForm': '打开表单',
  'questionnaires.openStudio': '打开设计器',
  'questionnaires.delete': '删除',
  'questionnaires.deleteConfirm': '确定要永久删除问卷“{title}”吗？所有版本、链接和已收集的回复都将被移除。',
  'questionnaires.backToProject': '返回项目',
  'questionnaires.deleteQuestionnaire': '删除问卷',
  'questionnaires.modalTitle': '新建问卷',
  'questionnaires.titleLabel': '标题',

  'studio.tab.builder': '问卷设计',
  'studio.tab.distribution': '链接分发',
  'studio.tab.quotas': '配额管理',
  'studio.tab.responses': '回复与导出',
  'studio.tab.analytics': '样本与浏览量',
  'builder.addSection': '添加分页',
  'builder.livePreview': '实时预览',
  'builder.backToEditor': '返回编辑器',
  'builder.saveDraft': '保存草稿*',
  'builder.saved': '已保存',
  'builder.saving': '保存中...',
  'builder.publish': '发布',
  'builder.languagesTitle': '问卷语言',
  'builder.editingLanguage': '当前编辑语言',
  'builder.defaultText': '默认 (英文)',

  'admin.usersTitle': '用户管理',
  'admin.usersSubtitle': '超级管理员控制用户账号与角色权限。',
  'admin.addUser': '添加用户',
  'admin.auditTitle': '审计日志',
  'admin.auditSubtitle': '系统管理操作的不可篡改记录。',

  'survey.loading': '正在加载问卷...',
  'survey.previewBanner': '实时预览模式 — 此处提交的回复不会保存到数据库。',
  'survey.sectionProgress': '第 {current} / {total} 部分: {title}',
  'survey.submit': '提交问卷',
  'survey.submitting': '提交中...',
  'survey.recorded': '回复已记录',
  'survey.continue': '继续',
  'survey.restartPreview': '重新开始预览',
  'survey.noSections': '尚未定义任何部分。',
  'survey.protectedTitle': '受保护的问卷',
  'survey.protectedDesc': '请输入提供给您的访问密码。',
  'survey.accessCodePlaceholder': '访问密码',
  'survey.unavailable': '问卷不可用',
  'survey.alreadySubmitted': '已提交过',
  'survey.alreadySubmittedDesc': '此问卷每台设备仅限提交一次，您的回复已被记录。',
  'survey.selectOption': '请选择...',
  'survey.yourAnswer': '您的回答',
  'survey.detailedAnswer': '请输入您的详细回答...',
  'survey.otherOption': '其他（请说明）',
  'survey.specifyPlaceholder': '请说明...',
  'survey.uploadPrompt': '点击上传图片、视频或文件',
  'survey.uploading': '上传中...',
  'survey.uploadHint': '最多 {maxFiles} 个文件，单个不超过 {maxMb} MB',
  'survey.testModeBanner': '测试模式 — 提交的回复将标记为测试数据，不计入正式配额。',
  'survey.scoreTitle': '总分',
  'survey.passingScore': '及格分数: {score}',
  'survey.passed': '通过 (PASS)',
  'survey.failed': '未通过 (NOT PASS)',
  'survey.softWarningTitle': '警告 — 您仍可继续',
  'survey.continueAnyway': '仍然继续',
};

const ko: Dictionary = {
  'app.name': 'SurveySystem',
  'app.subtitle': '관리자 및 설문지 스튜디오',
  'nav.projects': '프로젝트',
  'nav.users': '사용자',
  'nav.auditLogs': '감사 로그',
  'nav.signOut': '로그아웃',
  'common.loadingWorkspace': '작업 공간 불러오는 중...',
  'common.loading': '불러오는 중...',
  'common.cancel': '취소',
  'common.create': '생성',
  'common.creating': '생성 중...',
  'common.delete': '삭제',
  'common.deleting': '삭제 중...',
  'common.save': '저장',
  'common.language': '언어',
  'common.previous': '이전',
  'common.next': '다음',
  'common.yes': '예',
  'common.no': '아니오',
  'common.noDescription': '설명 없음',

  'login.email': '이메일',
  'login.password': '비밀번호',
  'login.signIn': '로그인',
  'login.signingIn': '로그인 중...',
  'login.demoAccounts': '데모 계정',

  'projects.title': '프로젝트',
  'projects.subtitle': '설문지, 팀 권한 및 수집된 설문 응답을 관리합니다.',
  'projects.newProject': '새 프로젝트',
  'projects.searchPlaceholder': '프로젝트 검색...',
  'projects.allStatuses': '모든 상태',
  'projects.active': '활성',
  'projects.archived': '보관됨',
  'projects.loading': '프로젝트 불러오는 중...',
  'projects.noneFound': '프로젝트를 찾을 수 없습니다.',
  'projects.questionnairesCount': '설문지 {count}개',
  'projects.responsesCount': '응답 {count}건',
  'projects.createTitle': '프로젝트 생성',
  'projects.nameLabel': '프로젝트 이름',
  'projects.descriptionLabel': '설명',
  'projects.deleteConfirm': '프로젝트 "{name}"을(를) 영구적으로 삭제하시겠습니까? 이 프로젝트의 모든 설문지, 링크 및 응답이 삭제됩니다.',
  'projects.backToProjects': '프로젝트 목록으로',
  'projects.archive': '보관',
  'projects.unarchive': '보관 해제',
  'projects.deleteProject': '프로젝트 삭제',
  'projects.teamTitle': '프로젝트 팀',

  'questionnaires.title': '설문지',
  'questionnaires.newQuestionnaire': '새 설문지',
  'questionnaires.empty': '아직 설문지가 없습니다. 새로 만들어 질문을 설계해 보세요.',
  'questionnaires.openForm': '양식 열기',
  'questionnaires.openStudio': '스튜디오 열기',
  'questionnaires.delete': '삭제',
  'questionnaires.deleteConfirm': '설문지 "{title}"을(를) 영구적으로 삭제하시겠습니까? 모든 버전, 링크 및 응답이 삭제됩니다.',
  'questionnaires.backToProject': '프로젝트로 돌아가기',
  'questionnaires.deleteQuestionnaire': '설문지 삭제',
  'questionnaires.modalTitle': '새 설문지',
  'questionnaires.titleLabel': '제목',

  'studio.tab.builder': '빌더',
  'studio.tab.distribution': '배포',
  'studio.tab.quotas': '할당량',
  'studio.tab.responses': '응답 및 내보내기',
  'studio.tab.analytics': '표본 및 조회수',
  'builder.addSection': '섹션 추가',
  'builder.livePreview': '미리보기',
  'builder.backToEditor': '편집기로 돌아가기',
  'builder.saveDraft': '초안 저장*',
  'builder.saved': '저장됨',
  'builder.saving': '저장 중...',
  'builder.publish': '게시',
  'builder.languagesTitle': '설문 언어',
  'builder.editingLanguage': '편집 중인 언어',
  'builder.defaultText': '기본값 (영어)',

  'admin.usersTitle': '사용자 관리',
  'admin.usersSubtitle': '최고 관리자의 사용자 계정 및 역할 제어.',
  'admin.addUser': '사용자 추가',
  'admin.auditTitle': '감사 로그',
  'admin.auditSubtitle': '관리 작업의 변경 불가능한 기록입니다.',

  'survey.loading': '설문지 불러오는 중...',
  'survey.previewBanner': '미리보기 모드 — 여기에 제출된 응답은 데이터베이스에 저장되지 않습니다.',
  'survey.sectionProgress': '섹션 {current} / {total}: {title}',
  'survey.submit': '설문 제출',
  'survey.submitting': '제출 중...',
  'survey.recorded': '응답이 기록되었습니다',
  'survey.continue': '계속',
  'survey.restartPreview': '미리보기 다시 시작',
  'survey.noSections': '정의된 섹션이 없습니다.',
  'survey.protectedTitle': '보호된 설문',
  'survey.protectedDesc': '제공받은 액세스 코드를 입력하세요.',
  'survey.accessCodePlaceholder': '액세스 코드',
  'survey.unavailable': '설문을 사용할 수 없음',
  'survey.alreadySubmitted': '이미 제출됨',
  'survey.alreadySubmittedDesc': '이 설문은 기기당 1회만 응답할 수 있으며 이미 응답이 기록되었습니다.',
  'survey.selectOption': '옵션을 선택하세요...',
  'survey.yourAnswer': '답변 입력',
  'survey.detailedAnswer': '자세한 답변을 입력하세요...',
  'survey.otherOption': '기타 (직접 입력)',
  'survey.specifyPlaceholder': '자세히 입력해 주세요...',
  'survey.uploadPrompt': '클릭하여 사진, 동영상 또는 파일 업로드',
  'survey.uploading': '업로드 중...',
  'survey.uploadHint': '최대 {maxFiles}개 파일, 파일당 최대 {maxMb} MB',
  'survey.testModeBanner': '테스트 모드 — 응답이 테스트 데이터로 기록되며 프로덕션 할당량에 영향을 주지 않습니다.',
  'survey.scoreTitle': '총점',
  'survey.passingScore': '합격 점수: {score}',
  'survey.passed': '합격 (PASS)',
  'survey.failed': '불합격 (NOT PASS)',
  'survey.softWarningTitle': '경고 — 계속 진행할 수 있습니다',
  'survey.continueAnyway': '계속 진행',
};

const ja: Dictionary = {
  'nav.projects': 'プロジェクト',
  'nav.users': 'ユーザー',
  'nav.auditLogs': '監査ログ',
  'nav.signOut': 'ログアウト',
  'common.cancel': 'キャンセル',
  'common.create': '作成',
  'common.delete': '削除',
  'common.language': '言語',
  'common.previous': '前へ',
  'common.next': '次へ',
  'common.yes': 'はい',
  'common.no': 'いいえ',
  'login.signIn': 'サインイン',
  'projects.title': 'プロジェクト',
  'projects.newProject': '新規プロジェクト',
  'projects.deleteProject': 'プロジェクト削除',
  'questionnaires.title': 'アンケート',
  'questionnaires.newQuestionnaire': '新規アンケート',
  'questionnaires.deleteQuestionnaire': 'アンケート削除',
  'survey.submit': 'アンケートを送信',
  'survey.recorded': '回答が記録されました',
  'survey.softWarningTitle': '警告 — このまま続行できます',
  'survey.continueAnyway': 'このまま続行',
};

const fr: Dictionary = {
  'nav.projects': 'Projets',
  'nav.users': 'Utilisateurs',
  'nav.auditLogs': "Journaux d'audit",
  'nav.signOut': 'Déconnexion',
  'common.cancel': 'Annuler',
  'common.create': 'Créer',
  'common.delete': 'Supprimer',
  'common.language': 'Langue',
  'common.previous': 'Précédent',
  'common.next': 'Suivant',
  'common.yes': 'Oui',
  'common.no': 'Non',
  'login.signIn': 'Se connecter',
  'projects.title': 'Projets',
  'projects.newProject': 'Nouveau projet',
  'projects.deleteProject': 'Supprimer le projet',
  'questionnaires.title': 'Questionnaires',
  'questionnaires.newQuestionnaire': 'Nouveau questionnaire',
  'questionnaires.deleteQuestionnaire': 'Supprimer le questionnaire',
  'survey.submit': 'Envoyer le sondage',
  'survey.recorded': 'Réponse enregistrée',
  'survey.softWarningTitle': 'Avertissement — vous pouvez continuer',
  'survey.continueAnyway': 'Continuer quand même',
};

const TRANSLATIONS: Record<LanguageCode, Dictionary> = {
  en,
  km,
  zh,
  ko,
  ja,
  fr,
};

export function isValidLanguageCode(value: string | null | undefined): value is LanguageCode {
  return Boolean(value && value in TRANSLATIONS);
}

export function translate(
  lang: LanguageCode,
  key: TranslationKey,
  vars?: Record<string, string | number>
): string {
  const dict = TRANSLATIONS[lang] || en;
  let text = dict[key] ?? en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    }
  }
  return text;
}

export function pickTranslation(
  fallback: string | undefined,
  translations: Record<string, string | undefined> | undefined,
  lang: string
): string {
  const translated = translations?.[lang]?.trim();
  if (translated) return translated;
  return fallback || '';
}

interface LanguageContextValue {
  language: LanguageCode;
  setLanguage: (lang: LanguageCode) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  language: DEFAULT_LANGUAGE,
  setLanguage: () => {},
  t: (key, vars) => translate(DEFAULT_LANGUAGE, key, vars),
});

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<LanguageCode>(DEFAULT_LANGUAGE);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (isValidLanguageCode(saved)) {
        setLanguageState(saved);
        document.documentElement.lang = saved;
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const setLanguage = (next: LanguageCode) => {
    setLanguageState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = next;
    }
  };

  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      setLanguage,
      t: (key, vars) => translate(language, key, vars),
    }),
    [language]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  return useContext(LanguageContext);
}
