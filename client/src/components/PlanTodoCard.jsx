import React from "react";
import { Play, Edit3, CheckCircle2, Circle, Loader2, XCircle, ListTodo } from "lucide-react";

export function PlanActionCard({ onExecute, onModify, disabled }) {
  return (
    <div className="plan-action-card" data-testid="plan-action-card">
      <div className="plan-action-info">
        <span className="plan-badge">计划模式</span>
        <span>以上为只读分析生成的执行计划，未改动任何文件。</span>
      </div>
      <div className="plan-action-btns">
        <button type="button" className="btn-primary btn-sm" disabled={disabled} onClick={onExecute}>
          <Play size={13} /> 执行计划
        </button>
        <button type="button" className="btn-secondary btn-sm" disabled={disabled} onClick={onModify}>
          <Edit3 size={13} /> 修改计划
        </button>
      </div>
    </div>
  );
}

export function TodoListCard({ todos }) {
  if (!Array.isArray(todos) || todos.length === 0) return null;
  const done = todos.filter((t) => t.status === "completed").length;
  return (
    <div className="todo-list-card" data-testid="todo-list-card">
      <div className="todo-list-head">
        <ListTodo size={14} />
        <span>任务清单</span>
        <span className="todo-list-progress">{done} / {todos.length}</span>
      </div>
      <ul className="todo-list-items">
        {todos.map((t) => (
          <li key={t.id} className={"todo-item status-" + t.status}>
            <span className="todo-icon">
              {t.status === "completed" ? <CheckCircle2 size={14} /> :
               t.status === "in_progress" ? <Loader2 size={14} className="spin" /> :
               t.status === "cancelled" ? <XCircle size={14} /> : <Circle size={14} />}
            </span>
            <span className="todo-text">{t.content}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
