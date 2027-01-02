-- Connection Group Calendar - category colors you can tell apart
-- Run any time after 03_seed.sql, and after the script that adds the church
-- dates. Safe to re-run.
--
-- Before: several categories were muted blue-greens or browns, and the browns
--         matched the app's buttons.
-- After:  each category has its own hue. Only colors still at their original
--         value change, so any you picked yourself in the app stay as they are.

update categories c
   set color = v.new
  from (values
    ('#b68235', '#3b82e6'),   -- Weekly C-Group: blue
    ('#a35a6b', '#ee7db6'),   -- Girls night: pink
    ('#4a6670', '#0e8a86'),   -- Guys night: teal
    ('#9c4f2f', '#7440bf'),   -- Worship night: purple
    ('#5f7042', '#4c9a2a'),   -- Football / watch party: green
    ('#3f6b5c', '#e5671a'),   -- Serve day / outreach: orange
    ('#7b6ca8', '#eebc1d'),   -- Birthday: yellow
    ('#7d5411', '#b82a36'),   -- Meal train / signup: red
    ('#5b6b8c', '#566070')    -- Mercy Hill: slate gray
  ) as v(old, new)
 where lower(c.color) = v.old;

-- What you have now.
select name, color from categories order by sort_order;
