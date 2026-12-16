import type {
  SmartListColor,
  SmartListIcon,
  SmartListRuleGroup,
} from '../smart-list';

export interface SmartListResponseDto {
  id: string;
  title: string;
  icon: SmartListIcon;
  color: SmartListColor;
  rules: SmartListRuleGroup;
  showCount: boolean;
  position: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSmartListDto {
  title: string;
  icon?: SmartListIcon;
  color?: SmartListColor;
  rules?: SmartListRuleGroup;
  showCount?: boolean;
}

export interface UpdateSmartListDto {
  title?: string;
  icon?: SmartListIcon;
  color?: SmartListColor;
  rules?: SmartListRuleGroup;
  showCount?: boolean;
}

export interface ReorderSmartListsDto {
  orderedIds: string[];
}
