from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import assert_document_access, get_current_user, get_user_org_ids
from app.core.database import get_db
from app.core.exceptions import AppError
from app.models import DocumentElement, Template, User
from app.schemas import TemplateCreateRequest

router = APIRouter(prefix="/templates", tags=["Templates"])


@router.get("")
def list_templates(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    org_ids = get_user_org_ids(db, user.id)
    rows = db.scalars(
        select(Template)
        .where(
            (Template.owner_id == user.id)
            | (Template.is_public.is_(True))
            | (Template.organization_id.in_(org_ids) if org_ids else False)
        )
        .order_by(Template.created_at.desc())
    ).all()
    return {
        "items": [
            {
                "id": t.id,
                "name": t.name,
                "description": t.description,
                "category": t.category,
                "field_schema": t.field_schema,
                "is_public": t.is_public,
                "owner_id": t.owner_id,
                "created_at": t.created_at,
            }
            for t in rows
        ]
    }


@router.post("", status_code=201)
def create_template(payload: TemplateCreateRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    schema = list(payload.field_schema)
    if payload.source_document_id:
        doc = assert_document_access(db, payload.source_document_id, user)
        els = db.scalars(select(DocumentElement).where(DocumentElement.document_id == doc.id)).all()
        schema = [
            {
                "page_index": e.page_index,
                "element_type": e.element_type,
                "x_norm": e.x_norm,
                "y_norm": e.y_norm,
                "width_norm": e.width_norm,
                "height_norm": e.height_norm,
                "rotation_deg": e.rotation_deg,
                "opacity": e.opacity,
                "payload": e.payload,
            }
            for e in els
        ]

    tpl = Template(
        owner_id=user.id,
        organization_id=payload.organization_id,
        name=payload.name.strip(),
        description=payload.description.strip(),
        category=payload.category.strip(),
        source_document_id=payload.source_document_id,
        field_schema=schema,
    )
    db.add(tpl)
    db.commit()
    db.refresh(tpl)
    return {"id": tpl.id, "name": tpl.name, "field_schema": tpl.field_schema, "created_at": tpl.created_at}


@router.post("/{template_id}/apply/{doc_id}")
def apply_template(template_id: str, doc_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    tpl = db.get(Template, template_id)
    if not tpl or (tpl.owner_id != user.id and not tpl.is_public):
        raise AppError("TEMPLATE_NOT_FOUND", "Template not found.", 404)
    doc = assert_document_access(db, doc_id, user, require_edit=True)

    added = []
    for idx, field in enumerate(tpl.field_schema or []):
        p_idx = min(int(field.get("page_index", 0)), doc.page_count - 1)
        el_type = field.get("element_type", "text")
        if el_type in ("signature", "stamp"):
            # Convert placeholder into a visual guide/text prompt until user chooses their asset
            payload_data = {"text": f"[{el_type.upper()} FIELD]", "color": "#4F46E5", "is_placeholder": True}
            el_type = "text"
        else:
            payload_data = field.get("payload") or {"text": "Field", "color": "#0F172A"}

        el = DocumentElement(
            id=str(uuid.uuid4()),
            document_id=doc.id,
            page_index=max(0, p_idx),
            element_type=el_type,
            x_norm=float(field.get("x_norm", 0.1)),
            y_norm=float(field.get("y_norm", 0.1)),
            width_norm=float(field.get("width_norm", 0.2)),
            height_norm=float(field.get("height_norm", 0.06)),
            rotation_deg=float(field.get("rotation_deg", 0.0)),
            opacity=float(field.get("opacity", 1.0)),
            layer_order=idx + 1,
            payload=payload_data,
            created_by=user.id,
        )
        db.add(el)
        added.append(el.id)
    doc.optimistic_version += 1
    db.commit()
    return {"status": "applied", "elements_added": len(added), "document_id": doc.id}


@router.delete("/{template_id}")
def delete_template(template_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    tpl = db.get(Template, template_id)
    if not tpl or tpl.owner_id != user.id:
        raise AppError("TEMPLATE_NOT_FOUND", "Template not found.", 404)
    db.delete(tpl)
    db.commit()
    return {"status": "deleted", "id": template_id}
