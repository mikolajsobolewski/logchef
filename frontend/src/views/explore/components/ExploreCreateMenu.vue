<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { BarChart3, Plus } from "lucide-vue-next";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const emit = defineEmits<{ aggregation: [] }>();
const { t } = useI18n();
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button variant="outline" size="sm" class="h-7 gap-1">
        <Plus class="size-3.5" />{{ t('ui.create') }}
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuItem @select="emit('aggregation')">
        <BarChart3 class="size-4" />{{ t('explore.aggregation') }}
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
