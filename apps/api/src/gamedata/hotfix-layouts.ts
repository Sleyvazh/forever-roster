/**
 * Disposition des lignes des tables du client de Forever 1.60.1.70938, pour lire les correctifs du cache du jeu (hotfix.ts).
 * Généré par scripts/hotfix-layouts.mjs d'après WoWDBDefs : ne pas modifier à la main.
 * Champs dans l'ordre des données : nom:type[*nombre] ; types i8 u8 i16 u16 i32 u32 i64 u64 f32, s = chaîne terminée par un zéro.
 */
export const HOTFIX_BUILD = "1.60.1.70938";
export const HOTFIX_LAYOUTS: Record<string, { hash: number; layout: string; fields: string }> = {
  ItemSparse: { hash: 0x919be54e, layout: "6FCC3191", fields: "Description_lang:s Display3_lang:s Display2_lang:s Display1_lang:s Display_lang:s ExpansionID:i32 DmgVariance:f32 LimitCategory:i32 DurationInInventory:u32 QualityModifier:f32 BagFamily:u32 StartQuestID:i32 LanguageID:i32 ItemRange:f32 StatPercentageOfSocket:f32*10 StatPercentEditor:i32*10 StatModifier_bonusStat:i32*10 Stackable:i32 MaxCount:i32 MinReputation:i32 RequiredAbility:u32 AllowableRace:i32*2 SellPrice:u32 BuyPrice:u32 VendorStackCount:u32 PriceVariance:f32 PriceRandomValue:f32 Flags:i32*5 OppositeFactionItemID:i32 ModifiedCraftingReagentItemID:i32 ContentTuningID:i32 PlayerLevelToItemLevelCurveID:i32 ItemLevelOffsetCurveID:i32 ItemLevelOffsetItemLevel:i32 ItemSquishEraID:i32 ItemNameDescriptionID:u16 RequiredTransmogHoliday:u16 RequiredHoliday:u16 Gem_properties:u16 Socket_match_enchantment_ID:u16 TotemCategoryID:u16 InstanceBound:u16 ZoneBound:u16*2 ItemSet:u16 LockID:u16 PageID:u16 ItemDelay:u16 MinFactionID:u16 RequiredSkillRank:u16 RequiredSkill:u16 ItemLevel:u16 AllowableClass:i16 ArtifactID:u8 SpellWeight:u8 SpellWeightCategory:u8 SocketType:u8*3 SheatheType:u8 Material:u8 PageMaterialID:u8 Bonding:u8 DamageType:u8 ContainerSlots:u8 RequiredPVPMedal:u8 RequiredPVPRank:i8 RequiredLevel:i8 InventoryType:i8 OverallQualityID:i8 AmmunitionType:u8" },
  Item: { hash: 0x50238ec2, layout: "9A2A4834", fields: "ClassID:i32 SubclassID:u8 Material:u8 InventoryType:i8 SheatheType:u8 ItemPetFoodID:i32 Sound_override_subclassID:i8 IconFileDataID:i32 ItemGroupSoundsID:u32 ContentTuningID:i32 ModifiedCraftingReagentItemID:i32 AmmunitionType:u8 CraftingQualityID:i32 ItemSquishEraID:i32 RecraftReagentCountPercentage:f32 OrderSource:u8" },
  ItemClass: { hash: 0xb977271e, layout: "35680EB8", fields: "ClassName_lang:s ClassID:i8 PriceModifier:f32 Flags:i32" },
  ItemSubClass: { hash: 0x95d8638f, layout: "1E67DB87", fields: "DisplayName_lang:s VerboseName_lang:s ID:i32 ClassID:i8 SubClassID:i8 AuctionHouseSortOrder:u8 PrerequisiteProficiency:i8 Flags:i32 DisplayFlags:i32 WeaponSwingSize:i8 PostrequisiteProficiency:i8" },
  ItemEffect: { hash: 0x4002a5b1, layout: "4CA77678", fields: "LegacySlotIndex:u8 TriggerType:u8 Charges:i16 CoolDownMSec:i32 CategoryCoolDownMSec:i32 SpellCategoryID:u16 SpellID:i32 ChrSpecializationID:u16 PlayerConditionID:i32" },
  ItemXItemEffect: { hash: 0x00cb674f, layout: "96F083AD", fields: "ItemEffectID:i32 ItemID:i32" },
  SpellName: { hash: 0x46c66698, layout: "782EE721", fields: "Name_lang:s" },
  SpellEffect: { hash: 0xf04238a5, layout: "5362E3D4", fields: "EffectAura:i16 DifficultyID:i16 EffectIndex:i32 Effect:u32 EffectAmplitude:f32 EffectAttributes:i32 EffectAuraPeriod:i32 EffectBonusCoefficient:f32 EffectChainAmplitude:f32 EffectChainTargets:i32 EffectItemType:i32 EffectMechanic:i32 EffectPointsPerResource:f32 EffectPos_facing:f32 EffectRealPointsPerLevel:f32 EffectTriggerSpell:i32 BonusCoefficientFromAP:f32 PvpMultiplier:f32 Coefficient:f32 Variance:f32 ResourceCoefficient:f32 GroupSizeBasePointsCoefficient:f32 EffectBasePointsF:f32 ScalingClass:i32 Node__Field_12_0_0_63534_001:i32 EffectMiscValue:i32*2 EffectRadiusIndex:u32*2 EffectSpellClassMask:i32*4 ImplicitTarget:i16*2 SpellID:i32" },
  SpellReagents: { hash: 0xab66c99f, layout: "FF40D202", fields: "SpellID:i32 Reagent:i32*8 ReagentCount:i16*8 ReagentReCraftCount:i16*8 ReagentSource:u8*8" },
  SpellItemEnchantment: { hash: 0xe05ac589, layout: "952B72B2", fields: "Name_lang:s HordeName_lang:s Duration:i32 Charges:i32 Effect:i32*3 EffectPointsMin:i32*3 EffectArg:u32*3 Flags:i32 EffectScalingPoints:f32*3 ScalingClass:i32 ScalingClassRestricted:i32 Condition_ID:i32 RequiredSkillID:i32 RequiredSkillRank:i32 MinLevel:i32 MaxLevel:i32 IconFileDataID:i32 ItemLevelMin:i32 ItemLevelMax:i32 TransmogUseConditionID:i32 TransmogCost:i32 ItemSquishEraID:i32 ItemVisual:u16 ItemLevel:u16" },
  SkillLineAbility: { hash: 0xff4446f6, layout: "224F7EA0", fields: "AbilityVerb_lang:s AbilityAllVerb_lang:s ID:i32 SkillLine:i16 Spell:i32 MinSkillLineRank:i16 ClassMask:i32 SupercedesSpell:i32 AcquireMethod:i32 TrivialSkillLineRankHigh:i16 TrivialSkillLineRankLow:i16 Flags:i32 NumSkillUps:i8 UniqueBit:i16 TradeSkillCategoryID:i16 SkillupSkillLineID:i16 Field_5_5_4_67090_014:i32*2 RaceMasks:i32*2" },
  TradeSkillCategory: { hash: 0x253a9b6b, layout: "7F2B6CD0", fields: "Name_lang:s HordeName_lang:s ParentTradeSkillCategoryID:u16 SkillLineID:u16 OrderIndex:i16 Flags:i32" },
  RandPropPoints: { hash: 0x5d8cefa6, layout: "4FD22743", fields: "DamageReplaceStatF:f32 DamageSecondaryF:f32 DamageReplaceStat:i32 DamageSecondary:i32 EpicF:f32*5 SuperiorF:f32*5 GoodF:f32*5 Epic:u32*5 Superior:u32*5 Good:u32*5" },
  ItemArmorTotal: { hash: 0x029d50fe, layout: "EB155D51", fields: "ItemLevel:i16 Cloth:f32 Leather:f32 Mail:f32 Plate:f32" },
  ItemArmorQuality: { hash: 0xb94a5807, layout: "2935AA9D", fields: "Qualitymod:f32*7" },
  ArmorLocation: { hash: 0xb1911544, layout: "FB67352F", fields: "Clothmodifier:f32 Leathermodifier:f32 Chainmodifier:f32 Platemodifier:f32 Modifier:f32" },
  ItemArmorShield: { hash: 0xffbb8dc2, layout: "7E6C94F9", fields: "Quality:f32*7 ItemLevel:u16" },
  ItemDamageOneHand: { hash: 0xe0a6bb08, layout: "56F30531", fields: "ItemLevel:u16 Quality:f32*7" },
  ItemDamageTwoHand: { hash: 0xd8c5fd43, layout: "56F30531", fields: "ItemLevel:u16 Quality:f32*7" },
  ItemDamageRanged: { hash: 0x30e32f7a, layout: "3CD722C1", fields: "ItemLevel:i32 Quality:f32*7" },
  ItemDamageThrown: { hash: 0x72fd7adb, layout: "3CD722C1", fields: "ItemLevel:i32 Quality:f32*7" },
  ItemDamageWand: { hash: 0xc2c866af, layout: "3CD722C1", fields: "ItemLevel:i32 Quality:f32*7" },
  Spell: { hash: 0xe111669e, layout: "E3D134FB", fields: "NameSubtext_lang:s Description_lang:s AuraDescription_lang:s" },
  ItemSet: { hash: 0x8e741a98, layout: "F79068A4", fields: "Name_lang:s SetFlags:i32 RequiredSkill:u32 RequiredSkillRank:u16 ItemID:u32*17" },
  ItemSetSpell: { hash: 0x8645bb79, layout: "2666A73F", fields: "ChrSpecID:u16 SpellID:u32 TraitSubTreeID:u16 Threshold:u8 ItemSetID:i32" },
  SpellMisc: { hash: 0xc603ee28, layout: "434B3607", fields: "Attributes:i32*17 DifficultyID:i16 CastingTimeIndex:u16 DurationIndex:u16 PvPDurationIndex:u16 RangeIndex:u16 SchoolMask:u8 Speed:f32 LaunchDelay:f32 MinDuration:f32 SpellIconFileDataID:i32 ActiveIconFileDataID:i32 ContentTuningID:i32 ShowFutureSpellPlayerConditionID:i32 SpellVisualScript:i32 ActiveSpellVisualScript:i32 SpellID:i32" },
  SpellDuration: { hash: 0xb423fa7a, layout: "4FDF0951", fields: "Duration:i32 DurationPerLevel:i32 MaxDuration:i32 DurationPerResource:i32" },
  ItemModifiedAppearance: { hash: 0xe491ac55, layout: "03A6C979", fields: "ID:i32 ItemID:i32 ItemAppearanceModifierID:i32 ItemAppearanceID:i32 OrderIndex:i32 TransmogSourceTypeEnum:u8 Flags:i32" },
  ItemAppearance: { hash: 0x42261b89, layout: "481C4281", fields: "DisplayType:i8 ItemDisplayInfoID:i32 DefaultIconFileDataID:i32 UiOrder:i32 TransmogPlayerConditionID:i32" },
  TraitNode: { hash: 0xe1432d63, layout: "A01A518A", fields: "ID:i32 TraitTreeID:i32 PosX:i32 PosY:i32 Type:u8 Flags:i32 TraitSubTreeID:i32" },
  TraitNodeEntry: { hash: 0x82e8d5d6, layout: "733B015D", fields: "ID:i32 TraitDefinitionID:i32 MaxRanks:i32 NodeEntryType:u8 TraitSubTreeID:i32" },
  TraitDefinition: { hash: 0xb292ac80, layout: "060A9F4C", fields: "OverrideName_lang:s OverrideSubtext_lang:s OverrideDescription_lang:s ID:i32 SpellID:i32 OverrideIcon:i32 OverridesSpellID:i32 VisibleSpellID:i32" },
  TraitNodeXTraitNodeEntry: { hash: 0xa4379e4e, layout: "802ED455", fields: "ID:i32 TraitNodeID:i32 TraitNodeEntryID:i32 Index:i32" },
  TraitEdge: { hash: 0x94d0af81, layout: "907C9B77", fields: "ID:i32 VisualStyle:i32 LeftTraitNodeID:i32 RightTraitNodeID:i32 Type:u8" },
};
